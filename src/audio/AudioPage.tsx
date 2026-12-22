import { ArrowLeft, Download, Loader, Mic, MicOff, Pause, Play, RotateCcw, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { getBasePathname } from '../appRouting';
import { DenoiseCancelledError, runDenoiseJob, type DenoiseJobRequest, type DenoiseJobResult } from './denoiseWorkerClient';
import { applyGainInPlace, applyGainToChannels, closeDecodeContext, computeSpectrogram, computeSpectrogramChannels, createPcmBuffer, decodeAudioBlob, encodeWavBuffer, pickRecorderMimeType, sliceChannels, type Spectrogram } from './audioProcessing';
import styles from './AudioPage.module.css';

type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'processing' | 'ready';
type PermissionDialog = 'explanation' | 'blocked' | null;
type TrimHandleName = 'start' | 'end';
type Recording = { buffer: AudioBuffer; spectrogram: Spectrogram; duration: number };

const minClipSeconds = 0.1;
const keyboardNudgeSeconds = 0.1;
const keyboardLargeNudgeSeconds = 1;
const spectrogramColumns = 960;
const denoiseAutoRunDelayMs = 300;
const denoiseOverlayDelayMs = 250;
const clipPreviewDelayMs = 150;

// Volume is applied to the clip when it is played or exported, so it is
// deliberately not part of the denoise cache key (it never changes the
// denoised signal, only its level).
function denoiseCacheKey(startSeconds: number, endSeconds: number, intensity: number): string {
    return `${startSeconds.toFixed(3)}:${endSeconds.toFixed(3)}:${intensity.toFixed(2)}`;
}

// Inferno-like colormap stops for the spectrogram.
const colormapStops: Array<[number, number, number]> = [
    [8, 6, 20],
    [87, 16, 110],
    [188, 55, 84],
    [249, 142, 9],
    [252, 255, 164]
];

function spectrogramColor(value: number): [number, number, number] {
    const clamped = Math.min(1, Math.max(0, value));
    const scaled = clamped * (colormapStops.length - 1);
    const stopIndex = Math.min(colormapStops.length - 2, Math.floor(scaled));
    const blend = scaled - stopIndex;
    const from = colormapStops[stopIndex];
    const to = colormapStops[stopIndex + 1];

    return [
        Math.round(from[0] + (to[0] - from[0]) * blend),
        Math.round(from[1] + (to[1] - from[1]) * blend),
        Math.round(from[2] + (to[2] - from[2]) * blend)
    ];
}

function describeMicError(error: unknown): string {
    const name = error instanceof DOMException ? error.name : '';

    if (name === 'NotAllowedError' || name === 'SecurityError') {
        return '';
    }

    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        return 'No microphone was found. Connect a microphone and try again.';
    }

    if (name === 'NotReadableError' || name === 'AbortError') {
        return 'Your microphone is busy in another app. Close it there and try again.';
    }

    return 'Recording could not be started. Check your microphone and try again.';
}

// The Permissions API does not cover "microphone" everywhere, so treat failures as "unknown".
function isStandaloneApp(): boolean {
    return window.matchMedia('(display-mode: standalone)').matches
        || window.matchMedia('(display-mode: minimal-ui)').matches;
}

function isAndroidDevice(): boolean {
    return /Android/i.test(navigator.userAgent);
}

async function queryMicrophonePermission(): Promise<PermissionState | 'unknown'> {
    try {
        const permission = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
        return permission?.state ?? 'unknown';
    } catch {
        return 'unknown';
    }
}

function formatTimestamp(seconds: number): string {
    const tenths = Math.round(seconds * 10);
    const wholeSeconds = Math.floor(tenths / 10);
    const minutes = Math.floor(wholeSeconds / 60);

    return `${minutes}:${String(wholeSeconds % 60).padStart(2, '0')}.${tenths % 10}`;
}

export default function AudioPage() {
    const [status, setStatus] = useState<RecorderStatus>('idle');
    const [error, setError] = useState('');
    const [recording, setRecording] = useState<Recording | null>(null);
    const [trimStart, setTrimStart] = useState(0);
    const [trimEnd, setTrimEnd] = useState(0);
    const [gainPercent, setGainPercent] = useState(100);
    const [noisePercent, setNoisePercent] = useState(0);
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [saved, setSaved] = useState(false);
    const [permissionDialog, setPermissionDialog] = useState<PermissionDialog>(null);
    const [denoisingBusy, setDenoisingBusy] = useState(false);
    const [denoiseView, setDenoiseView] = useState<{ key: string; spectrogram: Spectrogram } | null>(null);
    const [clipView, setClipView] = useState<{ key: string; spectrogram: Spectrogram } | null>(null);
    const denoiseResultRef = useRef<{ key: string; buffer: AudioBuffer; spectrogram: Spectrogram } | null>(null);
    const denoiseInFlightRef = useRef<{ key: string; promise: Promise<DenoiseJobResult> } | null>(null);
    const denoiseGenerationRef = useRef(0);
    const denoiseOverlayTimerRef = useRef(0);
    const denoisingBusyRef = useRef(false);
    const streamRef = useRef<MediaStream | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const recordStartRef = useRef(0);
    const previewUrlRef = useRef<string | null>(null);
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const playbackProgressRef = useRef<HTMLDivElement | null>(null);
    const clipSeconds = recording ? trimEnd - trimStart : 0;

    useEffect(() => {
        denoisingBusyRef.current = denoisingBusy;
    }, [denoisingBusy]);

    const buildDenoiseRequest = useCallback((recordingToProcess?: Recording | null): { key: string; request: DenoiseJobRequest } | null => {
        const source = recordingToProcess ?? recording;

        if (!source) {
            return null;
        }

        const intensity = noisePercent / 100;
        return {
            key: denoiseCacheKey(trimStart, trimEnd, intensity),
            request: {
                channels: sliceChannels(source.buffer, trimStart, trimEnd),
                sampleRate: source.buffer.sampleRate,
                intensity,
                spectrogramColumns
            }
        };
    }, [noisePercent, recording, trimEnd, trimStart]);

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

            // Only flag the UI as busy for jobs that outlast a short grace
            // period, so quick jobs never flash the overlay.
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
                setDenoiseView({ key, spectrogram: result.spectrogram });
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

    // Keep the spectrogram in sync with the denoise slider: after the setting
    // settles for a moment, process the clip so the graphic shows the effect.
    useEffect(() => {
        if (status !== 'ready' || !recording || noisePercent <= 0) {
            return;
        }

        const timer = window.setTimeout(() => {
            const built = buildDenoiseRequest();

            if (built) {
                void startDenoise(built.key, built.request).catch(() => undefined);
            }
        }, denoiseAutoRunDelayMs);

        return () => window.clearTimeout(timer);
    }, [buildDenoiseRequest, noisePercent, recording, startDenoise, status]);

    // Build a spectrogram of the selected clip including the volume boost, so
    // the graphic shows the same saturation the exported file would have.
    const buildClipView = useCallback((): { key: string; spectrogram: Spectrogram } | null => {
        if (!recording) {
            return null;
        }

        const intensity = noisePercent / 100;
        const key = `${denoiseCacheKey(trimStart, trimEnd, intensity)}:${gainPercent}`;
        const denoisedBuffer = denoiseView?.key === denoiseCacheKey(trimStart, trimEnd, intensity)
            ? denoiseResultRef.current?.buffer ?? null
            : null;

        let channel: Float32Array;
        let sampleRate: number;

        if (denoisedBuffer) {
            channel = denoisedBuffer.getChannelData(0);
            sampleRate = denoisedBuffer.sampleRate;
        } else {
            channel = sliceChannels(recording.buffer, trimStart, trimEnd)[0];
            sampleRate = recording.buffer.sampleRate;
        }

        // sliceChannels and getChannelData on the cached buffer must not be
        // mutated, so apply the gain to a copy only when it changes the level.
        if (gainPercent !== 100) {
            const gained = channel.slice(0);
            applyGainToChannels([gained], gainPercent / 100);
            channel = gained;
        }

        return { key, spectrogram: computeSpectrogramChannels(channel, sampleRate, spectrogramColumns) };
    }, [denoiseView, gainPercent, noisePercent, recording, trimEnd, trimStart]);

    // Keep the clip graphic in sync with the trim handles and volume slider:
    // a short debounce avoids recomputing the FFT on every slider drag step.
    useEffect(() => {
        if (status !== 'ready' || !recording || denoisingBusy) {
            return;
        }

        const desiredKey = `${denoiseCacheKey(trimStart, trimEnd, noisePercent / 100)}:${gainPercent}`;

        if (clipView?.key === desiredKey) {
            return;
        }

        const timer = window.setTimeout(() => {
            const view = buildClipView();

            if (view) {
                setClipView(view);
            }
        }, clipPreviewDelayMs);

        return () => window.clearTimeout(timer);
    }, [buildClipView, clipView, denoisingBusy, gainPercent, noisePercent, recording, status, trimEnd, trimStart]);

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

    const stopPreview = useCallback(() => {
        previewAudioRef.current?.pause();
        previewAudioRef.current = null;

        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }

        setIsPlaying(false);
    }, []);

    useEffect(() => {
        return () => {
            streamRef.current?.getTracks().forEach((track) => track.stop());

            if (recorderRef.current && recorderRef.current.state !== 'inactive') {
                recorderRef.current.stop();
            }

            previewAudioRef.current?.pause();
            previewAudioRef.current = null;

            if (previewUrlRef.current) {
                URL.revokeObjectURL(previewUrlRef.current);
                previewUrlRef.current = null;
            }

            closeDecodeContext();
        };
    }, []);

    useEffect(() => {
        if (status !== 'recording') {
            return;
        }

        const interval = window.setInterval(() => {
            setElapsedSeconds((Date.now() - recordStartRef.current) / 1000);
        }, 200);

        return () => window.clearInterval(interval);
    }, [status]);

    useEffect(() => {
        if (!recording) {
            return;
        }

        const canvas = canvasRef.current;

        if (!canvas) {
            return;
        }

        const draw = () => {
            const width = canvas.clientWidth;
            const height = canvas.clientHeight;

            if (width === 0 || height === 0) {
                return;
            }

            const devicePixelRatio = window.devicePixelRatio || 1;
            canvas.width = Math.round(width * devicePixelRatio);
            canvas.height = Math.round(height * devicePixelRatio);
            const context = canvas.getContext('2d');

            if (!context) {
                return;
            }

            const paint = (spectrogram: Spectrogram, fromX: number, toX: number) => {
                const { columns, rows, max, data } = spectrogram;
                const source = document.createElement('canvas');
                source.width = columns;
                source.height = rows;
                const sourceContext = source.getContext('2d');

                if (!sourceContext) {
                    return;
                }

                const image = sourceContext.createImageData(columns, rows);
                const logMax = Math.log1p(max);

                for (let index = 0; index < data.length; index += 1) {
                    const value = logMax > 0 ? Math.log1p(data[index]) / logMax : 0;
                    const [red, green, blue] = spectrogramColor(Math.pow(value, 0.8));
                    const pixel = index * 4;
                    image.data[pixel] = red;
                    image.data[pixel + 1] = green;
                    image.data[pixel + 2] = blue;
                    image.data[pixel + 3] = 255;
                }

                sourceContext.putImageData(image, 0, 0);
                context.imageSmoothingEnabled = true;
                context.imageSmoothingQuality = 'high';
                context.drawImage(source, fromX, 0, Math.max(1, toX - fromX), canvas.height);
            };

            context.clearRect(0, 0, canvas.width, canvas.height);
            paint(recording.spectrogram, 0, canvas.width);

            // The clip spectrogram (denoised + volume applied) only covers the
            // selected range, so map it onto that region of the full-width
            // graphic instead of stretching it across the recording.
            const currentKey = `${denoiseCacheKey(trimStart, trimEnd, noisePercent / 100)}:${gainPercent}`;

            if (clipView && clipView.key === currentKey) {
                paint(clipView.spectrogram, (trimStart / recording.duration) * canvas.width, (trimEnd / recording.duration) * canvas.width);
            }
        };

        draw();
        const observer = new ResizeObserver(draw);
        observer.observe(canvas);

        return () => observer.disconnect();
    }, [clipView, gainPercent, noisePercent, recording, trimEnd, trimStart]);

    useEffect(() => {
        if (!isPlaying || !recording) {
            return;
        }

        // Audio position is relative to the trimmed clip, so offset it onto the full spectrogram.
        let frame = 0;

        const update = () => {
            const audio = previewAudioRef.current;
            const progress = playbackProgressRef.current;

            if (audio && progress && recording.duration > 0) {
                const seconds = trimStart + audio.currentTime;
                progress.style.left = `${Math.min(100, (seconds / recording.duration) * 100)}%`;
            }

            frame = window.requestAnimationFrame(update);
        };

        frame = window.requestAnimationFrame(update);

        return () => window.cancelAnimationFrame(frame);
    }, [isPlaying, recording, trimStart]);

    const startRecording = useCallback(async () => {
        setError('');
        setSaved(false);
        stopPreview();

        if (!window.isSecureContext) {
            setStatus('idle');
            setError('Audio recording requires a secure connection. Open this site over https, or from localhost, then try again.');
            return;
        }

        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setStatus('idle');
            setError('Audio recording is not supported in this browser.');
            return;
        }

        setStatus('requesting');

        try {
            // Raw audio only for nature recording: disable all DSP the browser might
            // apply (noise suppression, auto gain control, echo cancellation) and
            // prefer a high sample rate so bird calls keep their detail.
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false,
                    sampleRate: 48000
                }
            });
            streamRef.current = stream;
            chunksRef.current = [];
            const mimeType = pickRecorderMimeType();
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 192000 } : undefined);
            recorderRef.current = recorder;

            recorder.onstart = () => {
                recordStartRef.current = Date.now();
                setElapsedSeconds(0);
                setStatus('recording');
            };

            recorder.onerror = () => {
                stream.getTracks().forEach((track) => track.stop());
                streamRef.current = null;
                setStatus('idle');
                setError('Recording failed unexpectedly. Please try again.');
            };

            recorder.onstop = async () => {
                stream.getTracks().forEach((track) => track.stop());
                streamRef.current = null;
                const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
                chunksRef.current = [];
                setStatus('processing');

                try {
                    const buffer = await decodeAudioBlob(blob);
                    setRecording({
                        buffer,
                        spectrogram: computeSpectrogram(buffer, spectrogramColumns),
                        duration: buffer.duration
                    });
                    setTrimStart(0);
                    setTrimEnd(buffer.duration);
                    setGainPercent(100);
                    setNoisePercent(0);
                    setStatus('ready');
                } catch {
                    setRecording(null);
                    setStatus('idle');
                    setError('The recording could not be processed. Please try recording again.');
                }
            };

            recorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    chunksRef.current.push(event.data);
                }
            };

            recorder.start(250);
        } catch (recordingError) {
            streamRef.current = null;
            setStatus('idle');
            const message = describeMicError(recordingError);

            if (message) {
                setError(message);
            } else {
                setPermissionDialog('blocked');
            }
        }
    }, [stopPreview]);

    const handleRecordPress = useCallback(async () => {
        setError('');

        if (!window.isSecureContext) {
            setStatus('idle');
            setError('Audio recording requires a secure connection. Open this site over https, or from localhost, then try again.');
            return;
        }

        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setStatus('idle');
            setError('Audio recording is not supported in this browser.');
            return;
        }

        const permission = await queryMicrophonePermission();

        if (permission === 'granted') {
            await startRecording();
        } else if (permission === 'denied') {
            setPermissionDialog('blocked');
        } else {
            setPermissionDialog('explanation');
        }
    }, [startRecording]);

    const stopRecording = useCallback(() => {
        if (recorderRef.current && recorderRef.current.state === 'recording') {
            recorderRef.current.stop();
        }
    }, []);

    const handlePlayToggle = useCallback(async () => {
        if (isPlaying) {
            stopPreview();
            return;
        }

        if (!recording) {
            return;
        }

        const built = buildDenoiseRequest();

        if (!built) {
            return;
        }

        stopPreview();

        let clip: { buffer: AudioBuffer };

        try {
            clip = await startDenoise(built.key, built.request);
        } catch (error) {
            if (!(error instanceof DenoiseCancelledError)) {
                setError('The clip could not be processed. Please try again.');
            }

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

        try {
            await audio.play();
            setIsPlaying(true);
        } catch {
            previewAudioRef.current = null;
            URL.revokeObjectURL(url);
            previewUrlRef.current = null;
            setIsPlaying(false);
        }
    }, [applyOutputGain, buildDenoiseRequest, gainPercent, isPlaying, recording, startDenoise, stopPreview]);

    const handleSave = useCallback(async () => {
        if (!recording) {
            return;
        }

        const built = buildDenoiseRequest();

        if (!built) {
            return;
        }

        stopPreview();

        try {
            const clip = await startDenoise(built.key, built.request);
            const blob = encodeWavBuffer(applyOutputGain(clip, gainPercent / 100));
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

            anchor.href = url;
            anchor.download = `dcbc-audio-${timestamp}.wav`;
            anchor.click();
            setSaved(true);
            window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (error) {
            if (!(error instanceof DenoiseCancelledError)) {
                setError('The clip could not be processed. Please try again.');
            }
        }
    }, [applyOutputGain, buildDenoiseRequest, gainPercent, recording, startDenoise, stopPreview]);

    const handleRerecord = useCallback(() => {
        stopPreview();
        recorderRef.current = null;
        denoiseGenerationRef.current += 1;
        denoiseResultRef.current = null;
        denoiseInFlightRef.current = null;

        if (denoiseOverlayTimerRef.current !== 0) {
            window.clearTimeout(denoiseOverlayTimerRef.current);
            denoiseOverlayTimerRef.current = 0;
        }

        setDenoisingBusy(false);
        setDenoiseView(null);
        setClipView(null);
        setRecording(null);
        setError('');
        setSaved(false);
        setGainPercent(100);
        setNoisePercent(0);
        setStatus('idle');
    }, [stopPreview]);

    const handleTrimStartChange = useCallback((value: number) => {
        setTrimStart((current) => {
            if (!recording) {
                return current;
            }

            return Math.max(0, Math.min(value, recording.duration - minClipSeconds));
        });
    }, [recording]);

    const handleTrimEndChange = useCallback((value: number) => {
        setTrimEnd((current) => {
            if (!recording) {
                return current;
            }

            return Math.min(recording.duration, Math.max(value, trimStart + minClipSeconds));
        });
    }, [recording, trimStart]);

    const applyTrimHandle = useCallback((handle: TrimHandleName, value: number) => {
        if (denoisingBusyRef.current) {
            return;
        }

        stopPreview();

        if (handle === 'start') {
            handleTrimStartChange(value);
        } else {
            handleTrimEndChange(value);
        }
    }, [handleTrimEndChange, handleTrimStartChange, stopPreview]);

    const handleTrimPointer = useCallback((handle: TrimHandleName, event: ReactPointerEvent<HTMLDivElement>) => {
        const handleElement = event.currentTarget;
        const graphic = handleElement.parentElement;

        if (!graphic || !recording) {
            return;
        }

        event.preventDefault();
        handleElement.setPointerCapture(event.pointerId);
        const rect = graphic.getBoundingClientRect();

        const move = (pointerEvent: PointerEvent) => {
            applyTrimHandle(handle, ((pointerEvent.clientX - rect.left) / rect.width) * recording.duration);
        };

        const finish = () => {
            handleElement.removeEventListener('pointermove', move);
            handleElement.removeEventListener('pointerup', finish);
            handleElement.removeEventListener('pointercancel', finish);
        };

        handleElement.addEventListener('pointermove', move);
        handleElement.addEventListener('pointerup', finish);
        handleElement.addEventListener('pointercancel', finish);
    }, [applyTrimHandle, recording]);

    const handleTrimKeyDown = useCallback((handle: TrimHandleName, event: ReactKeyboardEvent<HTMLDivElement>) => {
        const current = handle === 'start' ? trimStart : trimEnd;
        const delta = event.shiftKey ? keyboardLargeNudgeSeconds : keyboardNudgeSeconds;
        let nextValue: number;

        switch (event.key) {
            case 'ArrowLeft':
            case 'ArrowDown':
                nextValue = current - delta;
                break;
            case 'ArrowRight':
            case 'ArrowUp':
                nextValue = current + delta;
                break;
            case 'Home':
                nextValue = 0;
                break;
            case 'PageUp':
            case 'PageDown':
                nextValue = current + (event.key === 'PageUp' ? delta * 5 : -delta * 5);
                break;
            case 'End':
                nextValue = recording ? recording.duration : 0;
                break;
            default:
                return;
        }

        event.preventDefault();
        applyTrimHandle(handle, nextValue);
    }, [applyTrimHandle, recording, trimEnd, trimStart]);

    const handleGainChange = (value: number) => {
        stopPreview();
        setGainPercent(value);
    };

    const handleNoiseChange = (value: number) => {
        stopPreview();
        setNoisePercent(value);
    };

    const startPercent = recording ? (trimStart / recording.duration) * 100 : 0;
    const endPercent = recording ? (trimEnd / recording.duration) * 100 : 100;

    return (
        <main className={styles.page}>
            <header className={styles.topbar}>
                <div className={styles.toolbarRow}>
                    <div className={styles.brand}>
                        <a href={getBasePathname()} className={styles.ghostIconButton} title='Back to the birding map' aria-label='Back to the birding map'><ArrowLeft /></a>
                        <div className={styles.brandTitle}><strong>Audio</strong></div>
                    </div>
                </div>
            </header>

            <section className={styles.content}>
                <div className={styles.card} aria-live='polite'>
                    {error && <p className={styles.error} role='alert'>{error}</p>}

                    {status === 'ready' && recording ? (
                        <>
                            <p className={styles.metaLine}>Recording {formatTimestamp(recording.duration)}</p>

                            <div className={styles.spectrogram}>
                                <canvas ref={canvasRef} className={styles.spectrogramCanvas} aria-label={`Spectrogram of a ${formatTimestamp(recording.duration)} recording with a ${formatTimestamp(clipSeconds)} clip selected from ${formatTimestamp(trimStart)} to ${formatTimestamp(trimEnd)}`} />
                                <div className={styles.trimMask} style={{ left: 0, width: `${startPercent}%` }} aria-hidden='true' />
                                <div className={styles.trimMask} style={{ left: `${endPercent}%`, width: `${Math.max(0, 100 - endPercent)}%` }} aria-hidden='true' />
                                <div ref={playbackProgressRef} className={`${styles.playbackProgress} ${isPlaying ? styles.playbackProgressVisible : ''}`} aria-hidden='true' />
                                <div
                                    className={`${styles.trimHandle} ${styles.trimHandleStart}`}
                                    style={{ left: `${startPercent}%` }}
                                    role='slider'
                                    tabIndex={0}
                                    aria-label='Trim start'
                                    aria-valuemin={0}
                                    aria-valuemax={recording.duration}
                                    aria-valuenow={trimStart}
                                    aria-valuetext={formatTimestamp(trimStart)}
                                    onPointerDown={(event) => handleTrimPointer('start', event)}
                                    onKeyDown={(event) => handleTrimKeyDown('start', event)}
                                >
                                    <span className={styles.trimBadge}>{formatTimestamp(trimStart)}</span>
                                </div>
                                <div
                                    className={`${styles.trimHandle} ${styles.trimHandleEnd}`}
                                    style={{ left: `${endPercent}%` }}
                                    role='slider'
                                    tabIndex={0}
                                    aria-label='Trim end'
                                    aria-valuemin={0}
                                    aria-valuemax={recording.duration}
                                    aria-valuenow={trimEnd}
                                    aria-valuetext={formatTimestamp(trimEnd)}
                                    onPointerDown={(event) => handleTrimPointer('end', event)}
                                    onKeyDown={(event) => handleTrimKeyDown('end', event)}
                                >
                                    <span className={styles.trimBadge}>{formatTimestamp(trimEnd)}</span>
                                </div>
                                {denoisingBusy && (
                                    <div className={styles.denoiseOverlay} role='status' aria-live='polite'>
                                        <Loader className={styles.denoiseSpinner} aria-hidden='true' />
                                        <span>Applying noise reduction…</span>
                                    </div>
                                )}
                            </div>

                            <p className={styles.metaLine}>Clip {formatTimestamp(clipSeconds)} ({formatTimestamp(trimStart)} – {formatTimestamp(trimEnd)})</p>

                            <div className={styles.sliderField}>
                                <label className={styles.sliderLabel} htmlFor='audio-volume'>
                                    <span>Volume</span>
                                    <span>{gainPercent}%</span>
                                </label>
                                <input
                                    id='audio-volume'
                                    type='range'
                                    min={0}
                                    max={400}
                                    step={10}
                                    value={gainPercent}
                                    disabled={denoisingBusy}
                                    onChange={(event) => handleGainChange(Number(event.target.value))}
                                />
                            </div>

                            <div className={styles.sliderField}>
                                <label className={styles.sliderLabel} htmlFor='audio-noise'>
                                    <span>Noise reduction</span>
                                    <span>{noisePercent === 0 ? 'Off' : `${noisePercent}%`}</span>
                                </label>
                                <input
                                    id='audio-noise'
                                    type='range'
                                    min={0}
                                    max={100}
                                    step={10}
                                    value={noisePercent}
                                    disabled={denoisingBusy}
                                    onChange={(event) => handleNoiseChange(Number(event.target.value))}
                                />
                            </div>

                            <div className={styles.actions}>
                                <button type='button' className={styles.actionButton} onClick={handleRerecord} disabled={denoisingBusy} title='Discard this recording and record again' aria-label='Discard this recording and record again'>
                                    <RotateCcw />
                                </button>
                                <button type='button' className={`${styles.actionButton} ${styles.primaryActionButton}`} onClick={handlePlayToggle} disabled={denoisingBusy} title={isPlaying ? 'Stop preview' : 'Play the edited clip'} aria-label={isPlaying ? 'Stop preview' : 'Play the edited clip'}>
                                    {isPlaying ? <Pause /> : <Play />}
                                </button>
                                <button type='button' className={`${styles.actionButton} ${styles.outlineActionButton}`} onClick={handleSave} disabled={denoisingBusy} title='Save the edited clip as a WAV file' aria-label='Save the edited clip as a WAV file'>
                                    <Download />
                                </button>
                            </div>

                            {saved && <p className={styles.savedMessage}>Clip download started. Check your device downloads.</p>}
                        </>
                    ) : (
                        <>
                            <button
                                type='button'
                                className={`${styles.roundButton} ${status === 'recording' ? styles.roundButtonRecording : ''}`}
                                onClick={status === 'recording' ? stopRecording : handleRecordPress}
                                disabled={status === 'requesting' || status === 'processing'}
                                title={status === 'recording' ? 'Stop recording' : 'Start recording'}
                                aria-label={status === 'recording' ? 'Stop recording' : 'Start recording'}
                            >
                                {status === 'recording' ? <Square /> : <Mic />}
                            </button>

                            <p className={styles.metaLine}>
                                {status === 'recording' && `Recording… ${formatTimestamp(elapsedSeconds)}`}
                                {status === 'requesting' && 'Requesting microphone access…'}
                                {status === 'processing' && 'Processing recording…'}
                                {status === 'idle' && 'Tap to record audio from your microphone.'}
                            </p>
                        </>
                    )}
                </div>
            </section>

            {permissionDialog && (
                <div
                    className={styles.dialogBackdrop}
                    role='dialog'
                    aria-modal='true'
                    aria-labelledby='audio-permission-title'
                    onClick={() => setPermissionDialog(null)}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                            setPermissionDialog(null);
                        }
                    }}
                >
                    <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
                        {permissionDialog === 'explanation' ? (
                            <>
                                <div className={styles.dialogIcon}><Mic /></div>
                                <h2 id='audio-permission-title' className={styles.dialogTitle}>Allow microphone access</h2>
                                <p className={styles.dialogText}>This page records audio using your device microphone. Your browser will ask permission next — the audio is processed and saved on your device and nothing is uploaded.</p>
                                <div className={styles.dialogActions}>
                                    <button type='button' className={styles.dialogSecondaryButton} onClick={() => setPermissionDialog(null)}>Not now</button>
                                    <button
                                        type='button'
                                        className={styles.dialogPrimaryButton}
                                        onClick={() => {
                                            setPermissionDialog(null);
                                            void startRecording();
                                        }}
                                    >
                                        Continue
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className={styles.dialogIcon}><MicOff /></div>
                                <h2 id='audio-permission-title' className={styles.dialogTitle}>Microphone access is blocked</h2>
                                <p className={styles.dialogText}>The browser has blocked the microphone for this site, so it has to be re-enabled in settings before recording can work:</p>
                                {isStandaloneApp() ? (
                                    <ol className={styles.dialogSteps}>
                                        <li>Open this page in a regular browser tab — the app remembers its address, so a new tab lands on the same site.</li>
                                        <li>In that tab, tap the padlock (or sliders) icon in the address bar.</li>
                                        <li>Set microphone to <strong>Allow</strong>. The installed app shares this setting, so recording will work after reopening it.</li>
                                    </ol>
                                ) : (
                                    <ol className={styles.dialogSteps}>
                                        <li>Tap the padlock (or sliders) icon in the address bar.</li>
                                        <li>Open site or permissions settings for this page.</li>
                                        <li>Set microphone to <strong>Allow</strong>, then reload and try again.</li>
                                    </ol>
                                )}
                                {isAndroidDevice() && (
                                    <p className={styles.dialogText}>
                                        Note for Android: if it still does not record, check the device-level permission too —
                    Android Settings → Apps → Edge (or Chrome) → Permissions → Microphone, and make sure it is set to <strong>Allow</strong>.
                                    </p>
                                )}
                                <div className={styles.dialogActions}>
                                    <button
                                        type='button'
                                        className={styles.dialogPrimaryButton}
                                        onClick={() => {
                                            window.open(window.location.href, '_blank', 'noopener');
                                            setPermissionDialog(null);
                                        }}
                                    >
                                        Open in browser
                                    </button>
                                    <button type='button' className={styles.dialogSecondaryButton} onClick={() => setPermissionDialog(null)}>Got it</button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </main>
    );
}