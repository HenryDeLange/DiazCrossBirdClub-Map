import { AudioLines, ListMusic, ListXCorner, Loader, SkipBack, SkipForward, SquareCheckBig, SquareDashedPlus, SquareDashedX, TextAlignJustifyStart } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useTheme } from '../theme/useTheme';
import { drawSpectrogram, type SpectrogramClip } from './spectrogramCanvas';
import type { SpectrogramThemeName } from './spectrogramCanvasTheme';
import { denoiseIntensityLabel, formatTimestamp, keyboardLargeNudgeSeconds, keyboardNudgeSeconds, minClipSeconds, splitTimestamp } from './audioUtils';
import type { SpectrogramScale } from './spectrogramScale';
import type { ClipView, DenoiseIntensity, FrequencyAxis, KeepBand, Recording, TrimHandleName } from './audioTypes';
import styles from './AudioPage.module.css';

// Both trim positions while a handle is being dragged.
type TrimDraft = { start: number; end: number };

// Which frequency-band tool is armed, if any: 'draw' adds a keep band, 'erase'
// cuts every band the released box covers. Only one is armed at a time.
type BandTool = 'draw' | 'erase' | null;

// Smallest vertical drag (as a share of the graphic height) that still counts
// as a drawn band or erase; shorter drags are mistaps and are discarded.
const minBandDragFraction = 0.015;

// Crop width (as a share of the recording) below which the clip length no
// longer fits beside the two crop badges: it wraps onto a second row below
// them, and below a second threshold the badge order is start, clip length,
// then stop instead.
const clipLengthWrapFraction = 0.22;
const clipLengthRowWrapFraction = 0.13;

// Display-fraction gaps between the drawn bands (0 = top, 1 = bottom): the
// regions outside the keep bands. Bands are always disjoint (draws merge and
// erases cut), so no region is covered twice.
function displayGaps(bands: ReadonlyArray<{ top: number; bottom: number }>): Array<{ top: number; bottom: number }> {
    const sorted = [...bands].sort((first, second) => first.top - second.top);
    const gaps: Array<{ top: number; bottom: number }> = [];
    let cursor = 0;

    for (const band of sorted) {
        if (band.top > cursor) {
            gaps.push({ top: cursor, bottom: band.top });
        }

        cursor = Math.max(cursor, band.bottom);
    }

    if (cursor < 1) {
        gaps.push({ top: cursor, bottom: 1 });
    }

    return gaps;
}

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
    // Current noise-reduction intensity, cycled by the header button; the
    // dim masks mirror it (half strength at 50%, full at 100%).
    denoiseIntensity: DenoiseIntensity;
    onCycleDenoiseIntensity: () => void;
    // Drawn keep bands and their mutators: while 'draw' is armed a vertical
    // drag on the graphic adds a band (merging with any it touches), and
    // while 'erase' is armed a drag cuts the bands it covers.
    keepBands: KeepBand[];
    onKeepBandAdd: (lowHz: number, highHz: number) => void;
    onRemoveBandRange: (lowHz: number, highHz: number) => void;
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
    denoiseIntensity,
    onCycleDenoiseIntensity,
    keepBands,
    onKeepBandAdd,
    onRemoveBandRange,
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
    // Which band tool is armed, if any: vertical drags on the graphic then
    // draw or cut keep bands instead of seeking. The draft holds the box
    // under construction in display-fraction space (0 = top, 1 = bottom); a
    // released drag commits it as frequencies, a cancelled or tiny one is
    // discarded.
    const [activeBandTool, setActiveBandTool] = useState<BandTool>(null);
    const [draftBand, setDraftBand] = useState<{ top: number; bottom: number } | null>(null);
    const activeTheme: SpectrogramThemeName = isDarkMode ? 'dark' : 'light';
    const currentStart = draftTrim ? draftTrim.start : trimStart;
    const currentEnd = draftTrim ? draftTrim.end : trimEnd;
    const clipSeconds = currentEnd - currentStart;
    const startPercent = (currentStart / recording.duration) * 100;
    const endPercent = (currentEnd / recording.duration) * 100;
    // Narrow-crop label arrangement: below the first threshold the clip length
    // wraps onto its own row under the two crop badges; below the second, the
    // badges re-order so the length sits between (above) start and stop.
    const cropFraction = recording.duration > 0 ? clipSeconds / recording.duration : 1;
    const clipLengthBelowBadges = cropFraction < clipLengthWrapFraction;
    const clipLengthRow = cropFraction < clipLengthRowWrapFraction;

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
    // Latest scale and band mutators, so the drag gesture can read them from
    // window listeners without rebinding on every render.
    const bandToolRef = useRef<{
        scale: SpectrogramScale;
        add: (lowHz: number, highHz: number) => void;
        remove: (lowHz: number, highHz: number) => void;
    }>({
        scale,
        add: onKeepBandAdd,
        remove: onRemoveBandRange
    });

    // Synced after each render: the refs are only read from event handlers
    // and gesture listeners, which always run after this has updated them.
    useEffect(() => {
        trimRef.current = { start: trimStart, end: trimEnd };
        commitRef.current = { start: onTrimStartChange, end: onTrimEndChange, stopPreview: onStopPreview };
        seekRef.current = onSeek;
        bandToolRef.current = { scale, add: onKeepBandAdd, remove: onRemoveBandRange };
    }, [onSeek, onTrimEndChange, onTrimStartChange, onStopPreview, onKeepBandAdd, onRemoveBandRange, scale, trimEnd, trimStart]);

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

    // Drawing a keep band or erasing one: press anywhere on the graphic and
    // drag vertically. The drag is tracked in display-fraction space so the
    // frequencies are only resolved on release, which keeps a mid-gesture
    // resize or scale change from skewing the result. Listeners are bound to
    // the window (pointer capture can be dropped by a re-render) and moves
    // are coalesced into one state update per frame, exactly like the
    // trim-handle drag.
    const handleBandPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
        if (!activeBandTool || denoisingBusy) {
            return;
        }

        const target = event.target as HTMLElement;

        // Trim handles keep their own gesture, so presses landing on them
        // never start a band.
        if (target.closest('[role="slider"]')) {
            return;
        }

        const graphic = event.currentTarget;
        const rect = graphic.getBoundingClientRect();

        if (rect.height === 0) {
            return;
        }

        event.preventDefault();
        graphic.setPointerCapture(event.pointerId);

        const toFraction = (clientY: number) => Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
        const origin = toFraction(event.clientY);
        let latest = origin;
        let frame = 0;

        const flush = () => {
            frame = 0;
            setDraftBand({ top: Math.min(origin, latest), bottom: Math.max(origin, latest) });
        };

        const move = (pointerEvent: PointerEvent) => {
            latest = toFraction(pointerEvent.clientY);

            if (frame === 0) {
                frame = window.requestAnimationFrame(flush);
            }
        };

        // One handler for both pointerup and pointercancel: a cancelled gesture
        // (or a tap too short to be a band) leaves the keep bands untouched.
        const finish = (pointerEvent: PointerEvent) => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);

            if (frame !== 0) {
                window.cancelAnimationFrame(frame);
                frame = 0;
            }

            setDraftBand(null);

            if (pointerEvent.type === 'pointercancel') {
                return;
            }

            const top = Math.min(origin, latest);
            const bottom = Math.max(origin, latest);

            if (bottom - top < minBandDragFraction) {
                return;
            }

            const { scale: currentScale, add, remove } = bandToolRef.current;
            const highFrequency = currentScale.frequencyAtDisplayFraction(top);
            const lowFrequency = currentScale.frequencyAtDisplayFraction(bottom);

            if (highFrequency === null || lowFrequency === null) {
                return;
            }

            if (activeBandTool === 'draw') {
                add(Math.min(lowFrequency, highFrequency), Math.max(lowFrequency, highFrequency));
            } else {
                remove(Math.min(lowFrequency, highFrequency), Math.max(lowFrequency, highFrequency));
            }
        };

        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
    }, [activeBandTool, denoisingBusy]);

    // Clicking the spectrogram moves the playback cursor (not the trim) to
    // the clicked time and starts or continues the preview from there. Trim
    // handles keep their own gesture, and while a band tool is active every
    // press belongs to a drag, so clicking never seeks then.
    const handleSpectrogramClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
        if (activeBandTool || denoisingBusy || recording.duration === 0) {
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
    }, [activeBandTool, denoisingBusy, recording.duration]);

    // One toggle per tool: arming one disarms the other, so the graphic is
    // never in two band modes at once and the drafts never leak between them.
    const toggleBandTool = useCallback((tool: BandTool) => {
        setDraftBand(null);
        setActiveBandTool((current) => (current === tool ? null : tool));
    }, []);

    // The intensity button cycles off → 50% → 100% → off. Its icon states
    // which step is in effect; the pressed action is the next one. Off uses
    // the "music list on" motif, 50% left-aligns it, and 100% crosses it out.
    const IntensityIcon = denoiseIntensity === 0 ? ListMusic : denoiseIntensity === 0.5 ? TextAlignJustifyStart : ListXCorner;

    // Display-fraction geometry for the drawn bands: the top of the graphic is
    // the highest analysed frequency, so a band's high edge is its smaller
    // fraction. Bands the scale cannot place (outside the analysed range) are
    // dropped rather than drawn at a wrong position. The gaps carry the same
    // geometry: the coloured region is everything outside the bands.
    const drawnBands = keepBands.flatMap((band) => {
        const highFraction = scale.displayFractionAtFrequency(band.highHz);
        const lowFraction = scale.displayFractionAtFrequency(band.lowHz);

        if (highFraction === null || lowFraction === null) {
            return [];
        }

        return [{ id: band.id, top: Math.min(highFraction, lowFraction), bottom: Math.max(highFraction, lowFraction) }];
    });

    return (
        <>
            <div className={styles.spectrogramHeader}>
                <h2 className={styles.recordingHeading}>
                    <AudioLines className={styles.recordingHeadingIcon} aria-hidden='true' />
                    <span className={styles.recordingHeadingTime}><TimeLabel seconds={recording.duration} /></span>
                </h2>
                <div className={styles.spectrogramHeaderMeta}>
                    <button
                        type='button'
                        className={`${styles.iconButton} ${styles.bandToolButton} ${activeBandTool === 'draw' ? styles.bandToolButtonActive : ''}`}
                        aria-pressed={activeBandTool === 'draw'}
                        disabled={denoisingBusy}
                        title='Draw the frequency bands to keep on the spectrogram'
                        aria-label='Draw the frequency bands to keep on the spectrogram'
                        onClick={() => toggleBandTool('draw')}
                    >
                        {activeBandTool === 'draw' ? <SquareCheckBig aria-hidden='true' /> : <SquareDashedPlus aria-hidden='true' />}
                    </button>
                    <button
                        type='button'
                        className={`${styles.iconButton} ${styles.bandToolButton} ${activeBandTool === 'erase' ? styles.bandToolButtonActive : ''}`}
                        aria-pressed={activeBandTool === 'erase'}
                        disabled={denoisingBusy}
                        title='Draw over existing bands to remove them from the spectrogram'
                        aria-label='Draw over existing bands to remove them from the spectrogram'
                        onClick={() => toggleBandTool('erase')}
                    >
                        {activeBandTool === 'erase' ? <SquareCheckBig aria-hidden='true' /> : <SquareDashedX aria-hidden='true' />}
                    </button>
                    <button
                        type='button'
                        className={`${styles.iconButton} ${styles.bandToolButton} ${denoiseIntensity > 0 ? styles.bandToolButtonActive : ''}`}
                        disabled={denoisingBusy}
                        title={`Band mute: ${denoiseIntensityLabel(denoiseIntensity)}. Press to cycle to the next level.`}
                        aria-label={`Band mute: ${denoiseIntensityLabel(denoiseIntensity)}`}
                        onClick={onCycleDenoiseIntensity}
                    >
                        <IntensityIcon aria-hidden='true' />
                    </button>
                    <span className={styles.frequencyUnit}>{frequencyAxis.unit}</span>
                </div>
            </div>
            <div className={styles.spectrogramRow}>
                <div
                    className={`${styles.spectrogram} ${activeBandTool ? styles.spectrogramBandDrawing : ''}`}
                    onClick={handleSpectrogramClick}
                    onPointerDown={handleBandPointerDown}
                >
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
                        selection gets too narrow for it. Narrow crops wrap it
                        onto a second row below the badges, and the narrowest
                        crop re-orders the badges to start, clip length, stop. */}
                    <div
                        className={styles.clipTimeLabel}
                        style={{
                            left: `${startPercent}%`,
                            width: `${Math.max(0, endPercent - startPercent)}%`,
                            top: clipLengthBelowBadges && clipLengthRow ? '1.7rem' : undefined
                        }}
                        aria-hidden='true'
                    >
                        <span className={styles.clipTimeLabelPill}><TimeLabel seconds={clipSeconds} /></span>
                    </div>
                    {/* The regions outside the keep bands are dimmed whenever
                        a band tool is armed (so a drag reads as "keep this,
                        drop that") or the band mute is on (so the retained
                        strips stay normal colour while the rest matches the
                        intensity: half-strength at 50%, full at 100%). */}
                    {displayGaps(drawnBands).map((gap, index) => (
                        <div
                            key={`gap-${index}`}
                            className={`${styles.bandDimMask} ${denoiseIntensity === 0.5 ? styles.bandDimMaskPartial : ''} ${denoiseIntensity === 1 ? styles.bandDimMaskFull : ''} ${activeBandTool === 'erase' ? styles.bandDimMaskEraseActive : ''}`}
                            style={{
                                top: `${gap.top * 100}%`,
                                height: `${(gap.bottom - gap.top) * 100}%`,
                                // Masked only when a band tool is armed or the
                                // band mute is on — at intensity 0 with no tool
                                // the spectrogram stays exactly as recorded.
                                opacity: activeBandTool || denoiseIntensity > 0 ? 1 : 0
                            }}
                            aria-hidden='true'
                        />
                    ))}
                    {/* One dashed-edge overlay per drawn band, spanning the
                        full width: the band is a frequency range, so time stays
                        governed by the trim handles alone. Bands are inert
                        overlays — removed by drawing over them with the erase
                        tool; their frequency labels live on the scale column
                        beside the graphic. */}
                    {drawnBands.map((band) => (
                        <div
                            key={band.id}
                            className={styles.keepBand}
                            style={{ top: `${band.top * 100}%`, height: `${(band.bottom - band.top) * 100}%` }}
                            aria-hidden='true'
                        />
                    ))}
                    {draftBand && (
                        <div
                            className={`${styles.keepBand} ${styles.keepBandDraft} ${activeBandTool === 'erase' ? styles.keepBandDraftErasing : ''}`}
                            style={{ top: `${draftBand.top * 100}%`, height: `${(draftBand.bottom - draftBand.top) * 100}%` }}
                            aria-hidden='true'
                        />
                    )}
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
                        <span className={`${styles.trimBadge} ${clipLengthRow ? styles.trimBadgeAbove : ''} ${styles.trimBadgeStart}`} aria-hidden='true'><TimeLabel seconds={currentStart} /></span>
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
                        <span className={`${styles.trimBadge} ${clipLengthRow ? styles.trimBadgeAbove : ''} ${styles.trimBadgeEnd}`} aria-hidden='true'><TimeLabel seconds={currentEnd} /></span>
                        <SkipForward className={styles.trimIcon} aria-hidden='true' />
                    </div>
                    {denoisingBusy && (
                        <div className={styles.denoiseOverlay} role='status' aria-live='polite'>
                            <Loader className={styles.denoiseSpinner} aria-hidden='true' />
                            <span>Applying band mute…</span>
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
                    {/* The drawn bands' frequency range labels, placed on the
                        scale at the band's edges: the stop at the band's top
                        edge, the range label across its middle, and the start
                        at its bottom edge. */}
                    {frequencyAxis.bandLabels.map((label) => (
                        <div key={label.bandId} className={styles.bandAxisLabel} aria-hidden='true'>
                            <span
                                className={styles.bandAxisLabelEdge}
                                style={{
                                    top: `${label.topOffset}%`,
                                    transform: label.topOffset <= 2 ? 'translateY(0)' : label.topOffset >= 98 ? 'translateY(-100%)' : 'translateY(-50%)'
                                }}
                            >
                                {label.stopText}
                            </span>
                            {label.rangeText && (
                                <span
                                    className={styles.bandAxisLabelRange}
                                    style={{ top: `${label.midOffset}%`, transform: 'translateY(-50%)' }}
                                >
                                    {label.rangeText}
                                </span>
                            )}
                            <span
                                className={styles.bandAxisLabelEdge}
                                style={{
                                    top: `${label.bottomOffset}%`,
                                    transform: label.bottomOffset <= 2 ? 'translateY(0)' : label.bottomOffset >= 98 ? 'translateY(-100%)' : 'translateY(-50%)'
                                }}
                            >
                                {label.startText}
                            </span>
                        </div>
                    ))}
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