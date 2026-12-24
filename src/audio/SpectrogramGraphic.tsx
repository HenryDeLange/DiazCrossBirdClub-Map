import { AudioLines, Loader, SkipBack, SkipForward } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useTheme } from '../theme/useTheme';
import { drawSpectrogram, type SpectrogramClip } from './spectrogramCanvas';
import type { SpectrogramThemeName } from './spectrogramCanvasTheme';
import { formatTimestamp, keyboardLargeNudgeSeconds, keyboardNudgeSeconds, minClipSeconds, splitTimestamp } from './audioUtils';
import type { SpectrogramScale } from './spectrogramScale';
import type { ClipView, FrequencyAxis, Recording, TrimHandleName } from './audioTypes';
import styles from './AudioPage.module.css';

// Both trim positions while a handle is being dragged.
type TrimDraft = { start: number; end: number };

// Time text with a single muted decimal digit after the seconds (e.g. 0:05.3),
// used for the total length and every clip-time label on the graphic.
function TimeLabel({ seconds }: Readonly<{ seconds: number }>) {
    const { whole, fraction } = splitTimestamp(seconds);

    return (
        <>
            {whole}
            <span className={styles.timeFraction}>{fraction}</span>
        </>
    );
}

type SpectrogramGraphicProps = {
    recording: Recording;
    clipView: ClipView | null;
    clipViewKey: string;
    // True while a clip-view resample is running off-thread; a slow device
    // shows the busy spinner so the wait reads as intentional.
    clipViewBusy: boolean;
    trimStart: number;
    trimEnd: number;
    denoisingBusy: boolean;
    isPlaying: boolean;
    frequencyAxis: FrequencyAxis;
    scale: SpectrogramScale;
    previewAudioRef: RefObject<HTMLAudioElement | null>;
    onTrimStartChange: (value: number) => void;
    onTrimEndChange: (value: number) => void;
    onStopPreview: () => void;
    onSeek: (seconds: number) => void;
};

export const SpectrogramGraphic = memo(function SpectrogramGraphic({
    recording,
    clipView,
    clipViewKey,
    clipViewBusy,
    trimStart,
    trimEnd,
    denoisingBusy,
    isPlaying,
    frequencyAxis,
    scale,
    previewAudioRef,
    onTrimStartChange,
    onTrimEndChange,
    onStopPreview,
    onSeek
}: Readonly<SpectrogramGraphicProps>) {
    const { isDarkMode } = useTheme();
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const playbackProgressRef = useRef<HTMLDivElement | null>(null);
    // Draft trim values while a handle is being dragged. Heavy work (the FFT
    // clip view, denoise jobs, and canvas repaints) stays on the committed
    // values until the pointer is released, so dragging never stutters.
    const [draftTrim, setDraftTrim] = useState<TrimDraft | null>(null);
    const activeTheme: SpectrogramThemeName = isDarkMode ? 'dark' : 'light';
    const currentStart = draftTrim ? draftTrim.start : trimStart;
    const currentEnd = draftTrim ? draftTrim.end : trimEnd;
    const clipSeconds = currentEnd - currentStart;
    const startPercent = (currentStart / recording.duration) * 100;
    const endPercent = (currentEnd / recording.duration) * 100;

    // Redraw the spectrogram once the data changes or the component resizes.
    // The denoised clip overlay is only painted when its key matches the
    // committed trim, so a moved handle never shows the overlay at the wrong
    // position while the recompute is still in flight: the region simply keeps
    // the base graphic until the overlay catches up. (Trim positions are props
    // here, so dragging the handles does not repaint the canvas at all.)
    const draw = useCallback(() => {
        const canvas = canvasRef.current;

        if (!canvas) {
            return;
        }

        const clip: SpectrogramClip | null = clipView && clipView.key === clipViewKey
            ? { startSeconds: trimStart, endSeconds: trimEnd, spectrogram: clipView.spectrogram }
            : null;

        drawSpectrogram(canvas, {
            duration: recording.duration,
            spectrogram: recording.spectrogram,
            theme: activeTheme,
            scale,
            clip
        });
    }, [activeTheme, scale, clipView, clipViewKey, recording, trimEnd, trimStart]);

    // Keep the latest draw reachable from the resize observer so observing the
    // canvas only happens once, while repaints still use current settings.
    const drawRef = useRef(draw);

    useEffect(() => {
        drawRef.current = draw;
        draw();
    }, [draw]);

    useEffect(() => {
        const canvas = canvasRef.current;

        if (!canvas) {
            return;
        }

        const observer = new ResizeObserver(() => drawRef.current());
        observer.observe(canvas);

        return () => observer.disconnect();
    }, []);

    // Animate the playback progress bar. Audio position is relative to the
    // trimmed clip, so offset it onto the full spectrogram. The first position
    // is painted synchronously before the browser's next frame, so resuming
    // playback never flashes the bar at the old pause position.
    useLayoutEffect(() => {
        const progress = playbackProgressRef.current;

        if (isPlaying && progress && recording.duration > 0) {
            const seconds = trimStart + (previewAudioRef.current?.currentTime ?? 0);
            progress.style.left = `${Math.min(100, (seconds / recording.duration) * 100)}%`;
        }
    }, [isPlaying, previewAudioRef, recording, trimStart]);

    useLayoutEffect(() => {
        if (!isPlaying) {
            return;
        }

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
    }, [isPlaying, previewAudioRef, recording, trimStart]);

    // Clamp a candidate trim position so the two handles can never cross or
    // leave the recording.
    const clampTrim = useCallback((handle: TrimHandleName, value: number, start: number, end: number): TrimDraft => {
        if (handle === 'start') {
            return { start: Math.max(0, Math.min(value, end - minClipSeconds)), end };
        }

        return { start, end: Math.min(recording.duration, Math.max(value, start + minClipSeconds)) };
    }, [recording.duration]);

    // The latest trim values and commit handlers, kept in refs so the drag
    // gesture can read them without re-binding its listeners on every render.
    const trimRef = useRef({ start: trimStart, end: trimEnd });
    const commitRef = useRef<{ start: (value: number) => void; end: (value: number) => void; stopPreview: () => void }>({
        start: onTrimStartChange,
        end: onTrimEndChange,
        stopPreview: onStopPreview
    });
    // Latest seek handler, so the click gesture can read the current callback
    // without rebinding listeners on every render.
    const seekRef = useRef(onSeek);

    // Synced after each render: the refs are only read from event handlers
    // and gesture listeners, which always run after this has updated them.
    useEffect(() => {
        trimRef.current = { start: trimStart, end: trimEnd };
        commitRef.current = { start: onTrimStartChange, end: onTrimEndChange, stopPreview: onStopPreview };
        seekRef.current = onSeek;
    }, [onSeek, onTrimEndChange, onTrimStartChange, onStopPreview, trimEnd, trimStart]);

    // Keyboard nudges are discrete, so they commit straight away.
    const commitTrim = useCallback((handle: TrimHandleName, next: TrimDraft) => {
        if (denoisingBusy) {
            return;
        }

        commitRef.current.stopPreview();
        setDraftTrim(null);

        if (handle === 'start') {
            if (next.start !== trimRef.current.start) {
                commitRef.current.start(next.start);
            }
        } else if (next.end !== trimRef.current.end) {
            commitRef.current.end(next.end);
        }
    }, [denoisingBusy]);

    // While dragging, only the draft moves: pointer moves update two numbers so
    // React repositions the handles, badges, and clip length without touching
    // the canvas, the denoise worker, or the clip FFT. The committed trim (and
    // therefore all heavy recomputation) happens once, on release.
    //
    // Listeners are bound to the container rather than the handle element:
    // re-rendering the captured handle mid-gesture makes some browsers drop
    // pointer capture, which cancelled the drag and snapped the handle back.
    const handleTrimPointer = useCallback((handle: TrimHandleName, event: ReactPointerEvent<HTMLDivElement>, draft: TrimDraft) => {
        if (denoisingBusy) {
            return;
        }

        const handleElement = event.currentTarget;
        const graphic = handleElement.parentElement;

        if (!graphic) {
            return;
        }

        event.preventDefault();
        handleElement.setPointerCapture(event.pointerId);
        commitRef.current.stopPreview();

        const rect = graphic.getBoundingClientRect();
        const origin = { ...draft };
        let latest = origin;
        let frame = 0;

        const flush = () => {
            frame = 0;
            setDraftTrim(latest);
        };

        const move = (pointerEvent: PointerEvent) => {
            const value = ((pointerEvent.clientX - rect.left) / rect.width) * recording.duration;
            latest = clampTrim(handle, value, origin.start, origin.end);

            // Coalesce pointer moves into a single state update per frame.
            if (frame === 0) {
                frame = window.requestAnimationFrame(flush);
            }
        };

        const finish = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);

            if (frame !== 0) {
                window.cancelAnimationFrame(frame);
                frame = 0;
            }

            commitTrim(handle, latest);
        };

        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
    }, [clampTrim, commitTrim, denoisingBusy, recording]);

    const handleTrimKeyDown = useCallback((handle: TrimHandleName, event: ReactKeyboardEvent<HTMLDivElement>) => {
        const current = handle === 'start' ? trimRef.current.start : trimRef.current.end;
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
                nextValue = recording.duration;
                break;
            default:
                return;
        }

        event.preventDefault();
        commitTrim(handle, clampTrim(handle, nextValue, trimRef.current.start, trimRef.current.end));
    }, [clampTrim, commitTrim, recording.duration]);

    // Clicking the spectrogram moves the playback cursor (not the trim) to
    // the clicked time and starts or continues the preview from there. Trim
    // handles keep their own gesture, so clicks landing on them are ignored.
    const handleSpectrogramClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
        if (denoisingBusy || recording.duration === 0) {
            return;
        }

        if ((event.target as HTMLElement).closest('[role="slider"]')) {
            return;
        }

        const graphic = canvasRef.current?.parentElement;

        if (!graphic) {
            return;
        }

        const rect = graphic.getBoundingClientRect();

        if (rect.width === 0) {
            return;
        }

        const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
        seekRef.current(fraction * recording.duration);
    }, [denoisingBusy, recording.duration]);

    return (
        <>
            <div className={styles.spectrogramHeader}>
                <h2 className={styles.recordingHeading}>
                    <AudioLines className={styles.recordingHeadingIcon} aria-hidden='true' />
                    <span className={styles.recordingHeadingTime}><TimeLabel seconds={recording.duration} /></span>
                </h2>
                <div className={styles.spectrogramHeaderMeta}>
                    <span className={styles.frequencyUnit}>{frequencyAxis.unit}</span>
                </div>
            </div>
            <div className={styles.spectrogramRow}>
                <div className={styles.spectrogram} onClick={handleSpectrogramClick}>
                    <canvas
                        ref={canvasRef}
                        className={styles.spectrogramCanvas}
                        aria-label={`Spectrogram of a ${formatTimestamp(recording.duration)} recording with a ${formatTimestamp(clipSeconds)} clip selected`}
                    />
                    <div data-trim-mask className={styles.trimMask} style={{ left: 0, width: `${startPercent}%` }} aria-hidden='true' />
                    <div data-trim-mask className={styles.trimMask} style={{ left: `${endPercent}%`, width: `${Math.max(0, 100 - endPercent)}%` }} aria-hidden='true' />
                    <div ref={playbackProgressRef} className={`${styles.playbackProgress} ${isPlaying ? styles.playbackProgressVisible : ''}`} aria-hidden='true' />
                    {/* Clip length between the two crop-line badges; rendered
                        before the handles so the badges paint over it when the
                        selection gets too narrow for it. */}
                    <div
                        className={styles.clipTimeLabel}
                        style={{ left: `${startPercent}%`, width: `${Math.max(0, endPercent - startPercent)}%` }}
                        aria-hidden='true'
                    >
                        <span className={styles.clipTimeLabelPill}><TimeLabel seconds={clipSeconds} /></span>
                    </div>
                    <div
                        className={`${styles.trimHandle} ${styles.trimHandleStart}`}
                        style={{ left: `${startPercent}%` }}
                        role='slider'
                        tabIndex={0}
                        aria-label='Clip start time'
                        aria-valuemin={0}
                        aria-valuemax={recording.duration}
                        aria-valuenow={currentStart}
                        aria-valuetext={formatTimestamp(currentStart)}
                        onPointerDown={(event) => handleTrimPointer('start', event, { start: currentStart, end: currentEnd })}
                        onKeyDown={(event) => handleTrimKeyDown('start', event)}
                    >
                        <span className={`${styles.trimBadge} ${styles.trimBadgeStart}`} aria-hidden='true'><TimeLabel seconds={currentStart} /></span>
                        <SkipBack className={styles.trimIcon} aria-hidden='true' />
                    </div>
                    <div
                        className={`${styles.trimHandle} ${styles.trimHandleEnd}`}
                        style={{ left: `${endPercent}%` }}
                        role='slider'
                        tabIndex={0}
                        aria-label='Clip end time'
                        aria-valuemin={0}
                        aria-valuemax={recording.duration}
                        aria-valuenow={currentEnd}
                        aria-valuetext={formatTimestamp(currentEnd)}
                        onPointerDown={(event) => handleTrimPointer('end', event, { start: currentStart, end: currentEnd })}
                        onKeyDown={(event) => handleTrimKeyDown('end', event)}
                    >
                        <span className={`${styles.trimBadge} ${styles.trimBadgeEnd}`} aria-hidden='true'><TimeLabel seconds={currentEnd} /></span>
                        <SkipForward className={styles.trimIcon} aria-hidden='true' />
                    </div>
                    {denoisingBusy && (
                        <div className={styles.denoiseOverlay} role='status' aria-live='polite'>
                            <Loader className={styles.denoiseSpinner} aria-hidden='true' />
                            <span>Applying noise reduction…</span>
                        </div>
                    )}
                    {!denoisingBusy && clipViewBusy && (
                        <div className={styles.denoiseOverlay} role='status' aria-live='polite'>
                            <Loader className={styles.denoiseSpinner} aria-hidden='true' />
                            <span>Updating clip…</span>
                        </div>
                    )}
                </div>
                <div className={styles.frequencyAxis}>
                    {frequencyAxis.ticks.map((tick, index) => (
                        <div
                            key={`${tick.offset}-${index}`}
                            className={styles.frequencyTick}
                            style={{
                                top: `${tick.offset}%`,
                                transform: tick.offset <= 2 ? 'translateY(0)' : tick.offset >= 98 ? 'translateY(-100%)' : 'translateY(-50%)'
                            }}
                        >
                            <span className={styles.frequencyTickMark} aria-hidden='true' />
                            <span className={styles.frequencyLabel}>{tick.text}</span>
                        </div>
                    ))}
                </div>
            </div>
        </>
    );
});