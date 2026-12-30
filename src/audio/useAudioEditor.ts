import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { applyGainInPlace, createPcmBuffer, encodeWavBuffer, SPECTROGRAM_COLUMNS, sliceChannels, type Spectrogram } from './audioProcessing';
import { DenoiseCancelledError, runClipSpectrogramJob, runDenoiseJob, type DenoiseJobRequest, type DenoiseJobResult } from './denoiseWorkerClient';
import { blockedRangesOutsideKeepBands, buildBandScaleLabels, buildFrequencyAxis, clamp, clipFileName, denoiseCacheKey, mergeKeepBands, subtractRangesFromKeepBands } from './audioUtils';
import { buildSpectrogramScale } from './spectrogramScale';
import type { SpectrogramScale } from './spectrogramScale';
import type { ClipView, DenoiseIntensity, FrequencyAxis, KeepBand, Recording } from './audioTypes';

// Commits only happen on release (drags) or on a discrete toggle/key, never
// per pointer move, so denoise and clip-view work starts immediately on
// commit instead of waiting out a debounce or busy-overlay grace period.
// A blob download exposes no completion event, so the "started" feedback is
// transient only: it confirms the file was handed to the browser, not that
// the OS finished writing it.
const saveResetDelayMs = 3_000;
const downloadRevokeDelayMs = 10_000;
const processingFailedError = 'The clip could not be processed. Please try again.';
// Distinct save phases: 'preparing' shows the busy spinner while the clip is
// rendered/encoded, 'started' is the brief animated confirmation that the
// download was handed to the browser, and it auto-resets to 'idle'.
export type SaveState = 'idle' | 'preparing' | 'started';

export type AudioEditorState = {
    trimStart: number;
    trimEnd: number;
    gainPercent: number;
    denoiseIntensity: DenoiseIntensity;
    isPlaying: boolean;
    saveState: SaveState;
    error: string;
    denoisingBusy: boolean;
    clipView: ClipView | null;
    clipViewKey: string;
    clipViewBusy: boolean;
    frequencyAxis: FrequencyAxis;
    clipSeconds: number;
    previewAudioRef: RefObject<HTMLAudioElement | null>;
    scale: SpectrogramScale;
    // Frequency bands the user drew on the spectrogram to keep, sorted by
    // lowHz and never overlapping (draws merge, erases cut).
    keepBands: KeepBand[];
    // Visual band set while band editing is in progress; committing it is a
    // separate action so processing does not start mid-selection.
    pendingBands: KeepBand[];
    pendingBandsDirty: boolean;
    setTrimStart: (value: number) => void;
    setTrimEnd: (value: number) => void;
    stopPreview: () => void;
    setGainPercent: (value: number) => void;
    selectDenoiseIntensity: (intensity: DenoiseIntensity) => void;
    addKeepBand: (lowHz: number, highHz: number) => void;
    removeBandRange: (lowHz: number, highHz: number) => void;
    applyPendingKeepBands: () => void;
    seekTo: (seconds: number) => void;
    togglePlayback: () => Promise<void>;
    saveClip: () => Promise<void>;
};

// Mounted once per recording (keyed by its id), so trim, gain, noise, denoise
// caches, preview audio, and the saved flag all start fresh per capture and
// never leak between recordings.
export function useAudioEditor(recording: Recording): AudioEditorState {
    const [trimStart, setTrimStartState] = useState(0);
    const [trimEnd, setTrimEndState] = useState(recording.duration);
    const [gainPercent, setGainPercentState] = useState(100);
    const [denoiseIntensity, setDenoiseIntensityState] = useState<DenoiseIntensity>(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [saveState, setSaveState] = useState<SaveState>('idle');
    const [error, setError] = useState('');
    const [denoisingBusy, setDenoisingBusy] = useState(false);
    const saveStateTimerRef = useRef(0);
    const savingRef = useRef(false);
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
    const playbackGenerationRef = useRef(0);
    const previewUrlRef = useRef<string | null>(null);
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);
    // Clip-time position the preview should start (or continue) from when the
    // user clicks the spectrogram; consumed by the next playback start.
    const pendingSeekRef = useRef<number | null>(null);
    // Frequency bands the user drew on the spectrogram to keep. These are the
    // committed bands used by the denoise worker and playback. `pendingBands`
    // is the visual preview while a band tool is active; it is only folded
    // into `keepBands` when the user presses the checkmark.
    const [keepBands, setKeepBands] = useState<KeepBand[]>([]);
    const [pendingBands, setPendingBands] = useState<KeepBand[]>([]);
    const pendingBandsDirty = pendingBands.length !== keepBands.length
        || pendingBands.some((band, index) => band.lowHz !== keepBands[index]?.lowHz || band.highHz !== keepBands[index]?.highHz);
    const clipSeconds = trimEnd - trimStart;
    const sampleRate = recording.buffer.sampleRate;
    // Frequency ranges the denoise worker must attenuate: the complement of
    // the committed keep bands inside the analysed range. Pending band edits do
    // not reach the worker until they are committed.
    const blockedBands = useMemo(
        () => blockedRangesOutsideKeepBands(keepBands, sampleRate),
        [keepBands, sampleRate]
    );

    // The scale is the fixed bird-call warp over the full analysed range: at
    // intensity 0 or with nothing drawn the audio is untouched, and at partial
    // the kept-but-attenuated audio must stay visible too, so the display is
    // never cropped to the keep bands.
    const scale = useMemo(
        () => buildSpectrogramScale(sampleRate, []),
        [sampleRate]
    );

    // Labelled frequency scale beside the spectrogram; ticks follow the same
    // scale the rows are drawn through, while the band markers track the
    // staged band set so they recalculate as soon as a band is drawn or cut.
    const frequencyAxis = useMemo(() => {
        const axis = buildFrequencyAxis(scale, sampleRate);

        return { ...axis, bandLabels: buildBandScaleLabels(scale, pendingBands) };
    }, [pendingBands, sampleRate, scale]);

    const stopPreview = useCallback(() => {
        playbackGenerationRef.current += 1;
        previewAudioRef.current?.pause();
        previewAudioRef.current = null;

        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }

        setIsPlaying(false);
    }, []);

    // Any edit invalidates the previous save confirmation, so it never
    // lingers over settings that no longer match the downloaded clip.
    const clearSaveFeedback = useCallback(() => {
        if (saveStateTimerRef.current !== 0) {
            window.clearTimeout(saveStateTimerRef.current);
            saveStateTimerRef.current = 0;
        }

        setSaveState('idle');
    }, []);

    // Commit wrappers: flag busy synchronously, before the denoise/clip-view
    // effects ever run, so the spinner appears on the same frame the setting
    // changes instead of after a debounce/grace period. No-ops (same value)
    // never flash the busy state.
    const setTrimStart = useCallback((value: number) => {
        if (value === trimStart) {
            return;
        }

        clearSaveFeedback();
        setDenoisingBusy(true);
        setTrimStartState(value);
    }, [clearSaveFeedback, trimStart]);

    const setTrimEnd = useCallback((value: number) => {
        if (value === trimEnd) {
            return;
        }

        clearSaveFeedback();
        setDenoisingBusy(true);
        setTrimEndState(value);
    }, [clearSaveFeedback, trimEnd]);

    // Volume is not part of the denoise cache key, so it must not flag
    // denoisingBusy: no denoise job would ever run to clear it. The
    // clip-view effect flags clipViewBusy synchronously for gain changes
    // instead (and needs no busy flag at all when returning to 100%).
    const setGainPercent = useCallback((value: number) => {
        if (value === gainPercent) {
            return;
        }

        clearSaveFeedback();
        setGainPercentState(value);
    }, [clearSaveFeedback, gainPercent]);

    const selectDenoiseIntensity = useCallback((intensity: DenoiseIntensity) => {
        if (intensity === denoiseIntensity) {
            return;
        }

        stopPreview();
        clearSaveFeedback();
        setDenoisingBusy(true);
        setDenoiseIntensityState(intensity);
    }, [clearSaveFeedback, denoiseIntensity, stopPreview]);

    // Both mutate the visual band set while a tool is armed, so an in-flight
    // preview of the old selection is stopped first. Neither mutator processes
    // the clip until the checkmark commits `pendingBands`.
    const addKeepBand = useCallback((lowHz: number, highHz: number) => {
        stopPreview();
        setPendingBands((current) => {
            const source = pendingBandsDirty ? current : keepBands;

            return mergeKeepBands(source, lowHz, highHz);
        });
    }, [keepBands, pendingBandsDirty, stopPreview]);

    const removeBandRange = useCallback((lowHz: number, highHz: number) => {
        stopPreview();
        setPendingBands((current) => {
            const source = pendingBandsDirty ? current : keepBands;
            const next = subtractRangesFromKeepBands(source, lowHz, highHz);

            return next ?? source;
        });
    }, [keepBands, pendingBandsDirty, stopPreview]);

    // Applies the staged band edits, updates the axis markers, and only then
    // lets the denoise pipeline/cache key follow the new committed selection.
    // Adding the first band while the mute is off switches it on at the
    // partial strength so the selection is audible immediately. An explicit
    // strength set before the commit stays.
    const applyPendingKeepBands = useCallback(() => {
        stopPreview();

        if (!pendingBandsDirty) {
            return;
        }

        const firstBand = keepBands.length === 0;
        clearSaveFeedback();
        setDenoisingBusy(true);
        setKeepBands(pendingBands);
        setPendingBands(pendingBands);

        if (firstBand && denoiseIntensity === 0 && pendingBands.length > 0) {
            setDenoiseIntensityState(0.65);
        }
    }, [clearSaveFeedback, denoiseIntensity, keepBands.length, pendingBands, pendingBandsDirty, stopPreview]);

    const buildDenoiseRequest = useCallback((): { key: string; request: DenoiseJobRequest } | null => {
        const intensity = denoiseIntensity;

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
    }, [blockedBands, denoiseIntensity, recording, trimEnd, trimStart]);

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
        // Busy from the first frame of the job, not after a grace period.
        setDenoisingBusy(true);

        const promise = runDenoiseJob(request)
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

    // Keep the finished denoise pipeline in sync with committed settings,
    // starting immediately on commit (drags commit only on release, so there
    // is no per-move spam). A busy flag set by the commit wrapper is cleared
    // here when the result is already cached; an in-flight job for the same
    // key clears it when it finishes.
    useEffect(() => {
        const built = buildDenoiseRequest();

        if (!built) {
            return;
        }

        const finished = denoiseResultRef.current;

        if (finished && finished.key === built.key) {
            setDenoisingBusy(false);
            return;
        }

        const inFlight = denoiseInFlightRef.current;

        if (inFlight && inFlight.key === built.key) {
            return;
        }

        void startDenoise(built.key, built.request).catch(() => undefined);
    }, [buildDenoiseRequest, startDenoise]);

    // Keep the clip spectrogram in sync with the trim handles, volume, and
    // finished denoise output. The key changes the moment a setting commits,
    // and the effect below recomputes the overlay right away, so the graphic
    // can show the overlay only while it matches the current settings.
    const clipDenoiseKey = denoiseCacheKey(trimStart, trimEnd, denoiseIntensity, blockedBands);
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
        const denoiseChangedAudio = denoiseIntensity > 0 && blockedBands.length > 0;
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
        // Busy on the same frame the commit renders, not a tick later.
        setClipViewBusy(true);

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
    }, [blockedBands, clipDenoiseKey, clipView, clipViewBusy, clipViewKey, denoiseIntensity, denoisedVersion, gainPercent, recording, trimEnd, trimStart]);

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
            playbackGenerationRef.current += 1;
            if (saveStateTimerRef.current !== 0) {
                window.clearTimeout(saveStateTimerRef.current);
                saveStateTimerRef.current = 0;
            }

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
        const playbackGeneration = playbackGenerationRef.current;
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

        if (playbackGeneration !== playbackGenerationRef.current) {
            return;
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
            if (playbackGeneration === playbackGenerationRef.current) {
                setIsPlaying(true);
            }
        } catch {
            if (playbackGeneration === playbackGenerationRef.current) {
                previewAudioRef.current = null;
                URL.revokeObjectURL(url);
                previewUrlRef.current = null;
                setIsPlaying(false);
            }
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
        if (savingRef.current) {
            return;
        }

        savingRef.current = true;
        // Busy before any await, so the spinner shows on the click itself.
        if (saveStateTimerRef.current !== 0) {
            window.clearTimeout(saveStateTimerRef.current);
            saveStateTimerRef.current = 0;
        }

        setSaveState('preparing');
        setError('');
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
            // Only now is the file handed to the browser; show the transient
            // confirmation and auto-dismiss it instead of leaving it up.
            setSaveState('started');
            saveStateTimerRef.current = window.setTimeout(() => {
                saveStateTimerRef.current = 0;
                setSaveState('idle');
            }, saveResetDelayMs);
            window.setTimeout(() => URL.revokeObjectURL(url), downloadRevokeDelayMs);
        } catch (saveError) {
            if (!(saveError instanceof DenoiseCancelledError)) {
                setError(processingFailedError);
            }

            setSaveState('idle');
        } finally {
            savingRef.current = false;
        }
    }, [applyOutputGain, buildDenoiseRequest, gainPercent, recording, sampleRate, startDenoise, stopPreview, trimEnd, trimStart]);

    return {
        trimStart,
        trimEnd,
        gainPercent,
        denoiseIntensity,
        isPlaying,
        saveState,
        error,
        denoisingBusy,
        clipView,
        clipViewKey,
        clipViewBusy,
        frequencyAxis,
        clipSeconds,
        previewAudioRef,
        scale,
        keepBands,
        pendingBands,
        pendingBandsDirty,
        setTrimStart,
        setTrimEnd,
        stopPreview,
        setGainPercent,
        selectDenoiseIntensity,
        addKeepBand,
        removeBandRange,
        applyPendingKeepBands,
        seekTo,
        togglePlayback,
        saveClip
    };
}