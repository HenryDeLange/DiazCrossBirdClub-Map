import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { applyGainInPlace, createPcmBuffer, encodeWavBuffer, SPECTROGRAM_COLUMNS, sliceChannels, type Spectrogram } from './audioProcessing';
import { DenoiseCancelledError, runClipSpectrogramJob, runDenoiseJob, type DenoiseJobRequest, type DenoiseJobResult } from './denoiseWorkerClient';
import { buildFrequencyAxis, clamp, clipFileName, defaultBlockedBands, denoiseCacheKey, denoisePresetIntensity, narrowBands } from './audioUtils';
import { buildSpectrogramScale } from './spectrogramScale';
import type { SpectrogramScale } from './spectrogramScale';
import type { ClipView, DenoisePresetName, FrequencyAxis, Recording } from './audioTypes';

// The denoise job for a trim only starts once the settings have been stable
// for this long, so dragging handles or cycling the denoise preset never
// spams the worker with a job per pointer move.
const denoiseAutoRunDelayMs = 300;
// Quick denoise jobs finish within this grace period and must never flash the
// busy overlay; only slower jobs flag the UI as busy.
const denoiseOverlayDelayMs = 250;
const downloadRevokeDelayMs = 10_000;
const processingFailedError = 'The clip could not be processed. Please try again.';

export type AudioEditorState = {
    trimStart: number;
    trimEnd: number;
    gainPercent: number;
    denoisePreset: DenoisePresetName;
    isPlaying: boolean;
    saved: boolean;
    error: string;
    denoisingBusy: boolean;
    clipView: ClipView | null;
    clipViewKey: string;
    clipViewBusy: boolean;
    frequencyAxis: FrequencyAxis;
    clipSeconds: number;
    previewAudioRef: RefObject<HTMLAudioElement | null>;
    scale: SpectrogramScale;
    blockedBandIds: string[];
    setTrimStart: (value: number) => void;
    setTrimEnd: (value: number) => void;
    stopPreview: () => void;
    setGainPercent: (value: number) => void;
    setDenoisePreset: (preset: DenoisePresetName) => void;
    toggleBlockedBand: (id: string) => void;
    seekTo: (seconds: number) => void;
    togglePlayback: () => Promise<void>;
    saveClip: () => Promise<void>;
};

// Mounted once per recording (keyed by its id), so trim, gain, noise, denoise
// caches, preview audio, and the saved flag all start fresh per capture and
// never leak between recordings.
export function useAudioEditor(recording: Recording): AudioEditorState {
    const [trimStart, setTrimStart] = useState(0);
    const [trimEnd, setTrimEnd] = useState(recording.duration);
    const [gainPercent, setGainPercent] = useState(100);
    const [denoisePreset, setDenoisePresetState] = useState<DenoisePresetName>('off');
    const [isPlaying, setIsPlaying] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState('');
    const [denoisingBusy, setDenoisingBusy] = useState(false);
    // Bumped whenever a denoise result lands, because the cached result lives
    // in a ref and would otherwise never notify the clip-view effect that the
    // spectrogram it is showing is now stale.
    const [denoisedVersion, setDenoisedVersion] = useState(0);
    // Guards the async clip-view job: only the latest request may publish.
    const clipGenerationRef = useRef(0);
    // True while a clip-view resample is in flight, so slow devices can show
    // a busy indicator instead of looking frozen.
    const [clipViewBusy, setClipViewBusy] = useState(false);
    // Latest finished denoise pipeline, keyed by trim + intensity. Reads from
    // here must stay inside effects/callbacks so dragging trim handles only
    // re-renders what it moves.
    const denoiseResultRef = useRef<{ key: string; buffer: AudioBuffer; spectrogram: Spectrogram } | null>(null);
    // Trimmed + (optionally) denoised spectrogram for the selected clip,
    // published by the preview effect below as soon as its key is current.
    const [clipView, setClipView] = useState<ClipView | null>(null);
    const denoiseInFlightRef = useRef<{ key: string; promise: Promise<DenoiseJobResult> } | null>(null);
    const denoiseGenerationRef = useRef(0);
    const denoiseOverlayTimerRef = useRef(0);
    const previewUrlRef = useRef<string | null>(null);
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);
    // Clip-time position the preview should start (or continue) from when the
    // user clicks the spectrogram; consumed by the next playback start.
    const pendingSeekRef = useRef<number | null>(null);
    // Bands the user picked to block. Kept as state even at Off so toggling
    // bands before picking a strength sticks when they do.
    const [blockedBandIds, setBlockedBandIds] = useState<string[]>(defaultBlockedBands);
    const clipSeconds = trimEnd - trimStart;
    const sampleRate = recording.buffer.sampleRate;
    // Bands that actually get blocked. The display crop only applies while a
    // denoise strength above Off is selected: at Off the audio is untouched,
    // so the spectrogram should show the full analysed range too.
    const activeBlockedBands = useMemo(
        () => (denoisePresetIntensity(denoisePreset) > 0
            ? narrowBands.filter((band) => blockedBandIds.includes(band.id)).map((band) => band.range)
            : []),
        [blockedBandIds, denoisePreset]
    );
    // Bands handed to the denoise worker: the selection regardless of
    // strength, so toggling bands while at Off still caches correctly and
    // resumes the crop the moment a strength is picked.
    const blockedBands = useMemo(
        () => narrowBands.filter((band) => blockedBandIds.includes(band.id)).map((band) => band.range),
        [blockedBandIds]
    );

    // The scale combines the fixed bird-call warp with the band crop, so the
    // graphic, the tick marks, and the blocked ranges never disagree.
    const scale = useMemo(
        () => buildSpectrogramScale(sampleRate, activeBlockedBands),
        [activeBlockedBands, sampleRate]
    );

    // Labelled frequency scale beside the spectrogram; ticks follow the same
    // scale the rows are drawn through.
    const frequencyAxis = useMemo(
        () => buildFrequencyAxis(scale, sampleRate),
        [sampleRate, scale]
    );

    const stopPreview = useCallback(() => {
        previewAudioRef.current?.pause();
        previewAudioRef.current = null;

        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }

        setIsPlaying(false);
    }, []);

    const setDenoisePreset = useCallback((preset: DenoisePresetName) => {
        stopPreview();
        setDenoisePresetState(preset);
    }, [stopPreview]);

    const toggleBlockedBand = useCallback((id: string) => {
        stopPreview();
        setBlockedBandIds((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
    }, [stopPreview]);

    const buildDenoiseRequest = useCallback((): { key: string; request: DenoiseJobRequest } | null => {
        const intensity = denoisePresetIntensity(denoisePreset);

        return {
            key: denoiseCacheKey(trimStart, trimEnd, intensity, blockedBands),
            request: {
                channels: sliceChannels(recording.buffer, trimStart, trimEnd),
                sampleRate: recording.buffer.sampleRate,
                intensity,
                blockedBands,
                spectrogramColumns: SPECTROGRAM_COLUMNS
            }
        };
    }, [blockedBands, denoisePreset, recording, trimEnd, trimStart]);

    // Trim + (optional) denoise results are cached per trim/noise setting so
    // playback, the spectrogram, and the saved file all share one pipeline.
    const startDenoise = useCallback((key: string, request: DenoiseJobRequest): Promise<{ buffer: AudioBuffer; spectrogram: Spectrogram }> => {
        const cached = denoiseResultRef.current;

        if (cached && cached.key === key) {
            return Promise.resolve(cached);
        }

        const inFlight = denoiseInFlightRef.current;

        if (inFlight && inFlight.key === key) {
            return inFlight.promise;
        }

        denoiseGenerationRef.current += 1;
        const generation = denoiseGenerationRef.current;

        const startOverlay = () => {
            if (denoiseOverlayTimerRef.current !== 0) {
                return;
            }

            denoiseOverlayTimerRef.current = window.setTimeout(() => {
                denoiseOverlayTimerRef.current = 0;

                if (denoiseGenerationRef.current === generation) {
                    setDenoisingBusy(true);
                }
            }, denoiseOverlayDelayMs);
        };

        const promise = runDenoiseJob(request, startOverlay)
            .then((result) => {
                if (denoiseGenerationRef.current !== generation) {
                    throw new DenoiseCancelledError();
                }

                denoiseResultRef.current = { key, buffer: result.buffer, spectrogram: result.spectrogram };
                setDenoisedVersion((version) => version + 1);
                return result;
            })
            .finally(() => {
                if (denoiseGenerationRef.current === generation) {
                    if (denoiseOverlayTimerRef.current !== 0) {
                        window.clearTimeout(denoiseOverlayTimerRef.current);
                        denoiseOverlayTimerRef.current = 0;
                    }

                    setDenoisingBusy(false);
                }

                if (denoiseInFlightRef.current?.key === key) {
                    denoiseInFlightRef.current = null;
                }
            });

        denoiseInFlightRef.current = { key, promise };
        promise.catch(() => undefined);

        return promise;
    }, []);

    // Keep the finished denoise pipeline in sync with the selected trim: after
    // the settings settle for a moment, process the clip so dragging handles
    // and preset changes do not spam the worker (and so its spectrogram is
    // ready by the time playback needs it).
    useEffect(() => {
        const built = buildDenoiseRequest();

        if (!built) {
            return;
        }

        const finished = denoiseResultRef.current;

        if (finished && finished.key === built.key) {
            return;
        }

        const inFlight = denoiseInFlightRef.current;

        if (inFlight && inFlight.key === built.key) {
            return;
        }

        const timer = window.setTimeout(() => {
            void startDenoise(built.key, built.request).catch(() => undefined);
        }, denoiseAutoRunDelayMs);

        return () => window.clearTimeout(timer);
    }, [buildDenoiseRequest, startDenoise]);

    // Keep the clip spectrogram in sync with the trim handles, volume, and
    // finished denoise output. The key changes the moment a setting commits,
    // and the effect below recomputes the overlay right away, so the graphic
    // can show the overlay only while it matches the current settings.
    const clipDenoiseKey = denoiseCacheKey(trimStart, trimEnd, denoisePresetIntensity(denoisePreset), blockedBands);
    const clipViewKey = useMemo(
        () => `${clipDenoiseKey}:${gainPercent}:${denoisedVersion}`,
        [clipDenoiseKey, denoisedVersion, gainPercent]
    );
    // The clip overlay is resampled in the denoise worker (main-thread
    // fallback when no worker exists) so a committed crop or volume change
    // never blocks the UI with a 960-column FFT. The source follows the same
    // precedence as playback and export: the finished denoise pipeline when
    // its key matches, otherwise the trimmed raw recording.
    useEffect(() => {
        if (clipView?.key === clipViewKey || clipViewBusy) {
            return;
        }

        const denoised = denoiseResultRef.current;
        const useDenoised = Boolean(denoised && denoised.key === clipDenoiseKey);
        // The denoise pipeline still runs (and caches) at Off or with every
        // band unblocked — playback and export share it — but those results
        // are audio-identical to the raw trim. Repainting the clip region
        // with a resampled copy of the same audio is what made the selection
        // look like it shifted after a crop, so only a result the worker
        // actually altered — or a changed level — earns an overlay. The
        // worker passthrough condition is `intensity <= 0 || no bands`, so
        // mirroring it here keeps the overlay in sync with real changes.
        const denoiseChangedAudio = denoisePresetIntensity(denoisePreset) > 0 && blockedBands.length > 0;
        const overlayWanted = (useDenoised && denoiseChangedAudio) || gainPercent !== 100;

        // When no overlay is wanted, any previously published clipView goes
        // stale on its own (its key no longer matches) and simply stops being
        // drawn, so there is nothing to cancel here.
        if (!overlayWanted) {
            return;
        }

        const sourceBuffer = useDenoised ? (denoised as { buffer: AudioBuffer }).buffer : null;
        const channel = sourceBuffer ? sourceBuffer.getChannelData(0).slice(0) : sliceChannels(recording.buffer, trimStart, trimEnd)[0];
        const sampleRate = sourceBuffer ? sourceBuffer.sampleRate : recording.buffer.sampleRate;
        const generation = ++clipGenerationRef.current;
        // Flag the busy state from a task callback, not the effect body, so
        // the flag never cascades a render inside the effect itself.
        void Promise.resolve().then(() => {
            if (generation === clipGenerationRef.current) {
                setClipViewBusy(true);
            }
        });

        void runClipSpectrogramJob({ channel, sampleRate, gain: gainPercent / 100, columns: SPECTROGRAM_COLUMNS })
            .then(({ spectrogram }) => {
                if (generation !== clipGenerationRef.current) {
                    return;
                }

                // Publish only when the overlay still carries something the
                // base graphic cannot show; the generation guard above already
                // rejected settings that changed mid-flight.
                setClipView({ key: clipViewKey, denoised: useDenoised && denoiseChangedAudio, spectrogram });
            })
            .catch(() => undefined)
            .finally(() => {
                if (generation === clipGenerationRef.current) {
                    setClipViewBusy(false);
                }
            });
    }, [blockedBands, clipDenoiseKey, clipView, clipViewBusy, clipViewKey, denoisePreset, denoisedVersion, gainPercent, recording, trimEnd, trimStart]);

    // Volume is applied at output time so cached denoise results stay reusable
    // when the level slider moves.
    const applyOutputGain = useCallback((clip: { buffer: AudioBuffer }, gain: number): AudioBuffer => {
        if (gain === 1) {
            return clip.buffer;
        }

        const channels: Float32Array[] = [];

        for (let index = 0; index < clip.buffer.numberOfChannels; index += 1) {
            channels.push(clip.buffer.getChannelData(index));
        }

        const gained = createPcmBuffer(channels, clip.buffer.sampleRate);
        applyGainInPlace(gained, gain);
        return gained;
    }, []);

    // Stop the preview when the editor or the recording goes away.
    useEffect(() => {
        return () => {
            previewAudioRef.current?.pause();
            previewAudioRef.current = null;

            if (previewUrlRef.current) {
                URL.revokeObjectURL(previewUrlRef.current);
                previewUrlRef.current = null;
            }
        };
    }, []);

    const togglePlayback = useCallback(async () => {
        if (isPlaying) {
            stopPreview();
            return;
        }

        stopPreview();
        // At Off (or with nothing blocked) the job is a passthrough, so
        // playback and the saved file always share one pipeline.
        let clip: { buffer: AudioBuffer };
        const built = buildDenoiseRequest();

        if (!built) {
            clip = { buffer: createPcmBuffer(sliceChannels(recording.buffer, trimStart, trimEnd), sampleRate) };
        } else {
            try {
                clip = await startDenoise(built.key, built.request);
            } catch (playbackError) {
                if (!(playbackError instanceof DenoiseCancelledError)) {
                    setError(processingFailedError);
                }

                return;
            }
        }

        const blob = encodeWavBuffer(applyOutputGain(clip, gainPercent / 100));
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        const audio = new Audio(url);
        previewAudioRef.current = audio;

        audio.onended = () => {
            if (previewAudioRef.current === audio) {
                previewAudioRef.current = null;
            }

            if (previewUrlRef.current === url) {
                URL.revokeObjectURL(url);
                previewUrlRef.current = null;
            }

            setIsPlaying(false);
        };

        // A click on the spectrogram may have queued a start position; the
        // clip audio always covers trimStart..trimEnd, so the offset within
        // the blob is the queued time minus the trim start. currentTime is
        // only assignable once metadata has load, so wait for it when needed.
        const seek = pendingSeekRef.current;
        pendingSeekRef.current = null;

        if (seek !== null) {
            const offset = clamp(seek - trimStart, 0, clip.buffer.duration);

            if (offset > 0) {
                const applySeek = () => {
                    audio.currentTime = Math.min(offset, audio.duration || offset);
                };

                if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
                    applySeek();
                } else {
                    audio.addEventListener('loadedmetadata', applySeek, { once: true });
                }
            }
        }

        try {
            await audio.play();
            setIsPlaying(true);
        } catch {
            previewAudioRef.current = null;
            URL.revokeObjectURL(url);
            previewUrlRef.current = null;
            setIsPlaying(false);
        }
    }, [applyOutputGain, buildDenoiseRequest, gainPercent, isPlaying, recording, sampleRate, startDenoise, stopPreview, trimEnd, trimStart]);

    // Starts (or continues) preview playback from a position inside the
    // selected clip, e.g. when the user clicks the spectrogram. When audio is
    // already playing it jumps immediately; otherwise the position is queued
    // for the next playback start.
    const seekTo = useCallback((seconds: number) => {
        const offset = clamp(seconds, trimStart, trimEnd);
        const audio = previewAudioRef.current;

        if (audio) {
            audio.currentTime = clamp(offset - trimStart, 0, audio.duration || 0);
            return;
        }

        pendingSeekRef.current = offset;
        void togglePlayback();
    }, [togglePlayback, trimEnd, trimStart]);

    // A trim change can leave a queued seek outside the new selection; clamp
    // it so playback never starts from a discarded region.
    useEffect(() => {
        if (pendingSeekRef.current !== null) {
            pendingSeekRef.current = clamp(pendingSeekRef.current, trimStart, trimEnd);
        }
    }, [trimEnd, trimStart]);

    const saveClip = useCallback(async () => {
        stopPreview();
        // At Off (or with nothing blocked) the job is a passthrough, so the
        // saved file and the preview always share one pipeline.
        const built = buildDenoiseRequest();

        try {
            const clip = built
                ? await startDenoise(built.key, built.request)
                : { buffer: createPcmBuffer(sliceChannels(recording.buffer, trimStart, trimEnd), sampleRate) };
            const blob = encodeWavBuffer(applyOutputGain(clip, gainPercent / 100));
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');

            anchor.href = url;
            // Named after when the recording finished, not when the download
            // starts, so the timestamp stays meaningful.
            anchor.download = clipFileName(recording.finishedAt);
            anchor.click();
            setSaved(true);
            window.setTimeout(() => URL.revokeObjectURL(url), downloadRevokeDelayMs);
        } catch (saveError) {
            if (!(saveError instanceof DenoiseCancelledError)) {
                setError(processingFailedError);
            }
        }
    }, [applyOutputGain, buildDenoiseRequest, gainPercent, recording, sampleRate, startDenoise, stopPreview, trimEnd, trimStart]);

    return {
        trimStart,
        trimEnd,
        gainPercent,
        denoisePreset,
        isPlaying,
        saved,
        error,
        denoisingBusy,
        clipView,
        clipViewKey,
        clipViewBusy,
        frequencyAxis,
        clipSeconds,
        previewAudioRef,
        scale,
        blockedBandIds,
        setTrimStart,
        setTrimEnd,
        stopPreview,
        setGainPercent,
        setDenoisePreset,
        toggleBlockedBand,
        seekTo,
        togglePlayback,
        saveClip
    };
}