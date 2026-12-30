import { AudioLines, AudioLinesOff, AudioLinesX, Loader, SkipBack, SkipForward, SquareCheckBig, SquareMinus, SquarePlus } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { useTheme } from '../theme/useTheme';
import { spectrogramFrequencyBounds } from './audioProcessing';
import styles from './AudioPage.module.css';
import type { ClipView, DenoiseIntensity, FrequencyAxis, KeepBand, Recording, TrimHandleName } from './audioTypes';
import { denoiseIntensityLabel, denoiseIntensitySteps, formatTimestamp, keyboardLargeNudgeSeconds, keyboardNudgeSeconds, minClipSeconds, splitTimestamp } from './audioUtils';
import { drawSpectrogram, type SpectrogramClip } from './spectrogramCanvas';
import type { SpectrogramThemeName } from './spectrogramCanvasTheme';
import type { SpectrogramScale } from './spectrogramScale';

// Both trim positions while a handle is being dragged.
type TrimDraft = { start: number; end: number };

// Which frequency-band tool is armed, if any: 'draw' adds a keep band, 'erase'
// cuts every band the released box covers. Only one is armed at a time.
type BandTool = 'draw' | 'erase' | null;

// Icon for each band-mute strength in the header's linked toggle group:
// plain AudioLines for off, crossed for half, and off for full.
function denoiseIntensityIcon(intensity: DenoiseIntensity) {
    return intensity === 0 ? AudioLines : intensity === 0.5 ? AudioLinesX : AudioLinesOff;
}

// Smallest vertical drag (as a share of the graphic height) that still counts
// as a drawn band or erase; shorter drags are mistaps and are discarded.
const minBandDragFraction = 0.015;

// Arrangement of the three crop-time labels (start badge, clip-length pill,
// end badge) once the crop grows too narrow for one row: 'inline' keeps all
// three on the badge row, 'pillBelow' drops the clip length onto the row
// below the badges while it stays centred on the crop, and 'stacked'
// additionally steps the end badge down to a third row so all three read as
// one column under the start time.
type ClipLabelPlacement = 'inline' | 'pillBelow' | 'stacked';

// Rendered pixel measurements the crop-label wrap decision is made from.
type CropLabelMetrics = {
    // Width of the crop region itself (the distance between the handle lines).
    cropWidth: number;
    // Distance each badge keeps from its handle line (the .trimBadgeStart and
    // .trimBadgeEnd insets), in pixels.
    badgeInset: number;
    startWidth: number;
    endWidth: number;
    pillWidth: number;
};

// Minimum pixel gap kept between the crop-time labels so they separate before
// they can touch.
const labelClearancePx = 2;

// Pick the crop-label arrangement from the measured labels. This is a pure
// function of the crop width — the same crop always gets the same arrangement,
// so widening the crop lifts the labels back up the moment there is room and
// nothing can get stuck between renders. On the badge row the pill is centred
// on the crop, so it clears the start badge while its left edge stays right of
// that badge plus the clearance, and clears the end badge while its right
// edge stays left of that badge minus the clearance; the two badges share the
// row and touch once their widths plus insets exceed the crop. The badge
// threshold is always the tighter one, so the clip length always wraps before
// the end badge steps down: the reading order stays start, clip length, end.
function pickCropLabelPlacement(metrics: CropLabelMetrics): ClipLabelPlacement {
    const { cropWidth, badgeInset, startWidth, endWidth, pillWidth } = metrics;
    const badgesFit = cropWidth >= startWidth + endWidth + 2 * badgeInset + labelClearancePx;

    if (!badgesFit) {
        return 'stacked';
    }

    const pillHalfWidth = pillWidth / 2;
    const pillClearsStart = cropWidth / 2 - pillHalfWidth >= badgeInset + startWidth + labelClearancePx;
    const pillClearsEnd = cropWidth / 2 + pillHalfWidth <= cropWidth - badgeInset - endWidth - labelClearancePx;

    return pillClearsStart && pillClearsEnd ? 'inline' : 'pillBelow';
}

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
    // Current band-mute strength, picked from the header's linked toggle
    // group; the dim masks mirror it (half strength at 50%, full at 100%).
    denoiseIntensity: DenoiseIntensity;
    onDenoiseIntensityChange: (intensity: DenoiseIntensity) => void;
    // Staged visual edits to the drawn keep bands: while 'draw' is armed a
    // vertical drag on the graphic adds a band (merging with any it touches),
    // and while 'erase' is armed a drag cuts the bands it covers. Neither
    // reaches the audio pipeline until `onApplyKeepBands` runs.
    pendingBands: KeepBand[];
    pendingBandsDirty: boolean;
    onKeepBandAdd: (lowHz: number, highHz: number) => void;
    onRemoveBandRange: (lowHz: number, highHz: number) => void;
    onApplyKeepBands: () => void;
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
    onDenoiseIntensityChange,
    pendingBands,
    pendingBandsDirty,
    onKeepBandAdd,
    onRemoveBandRange,
    onApplyKeepBands,
    onTrimStartChange,
    onTrimEndChange,
    onStopPreview,
    onSeek
}: Readonly<SpectrogramGraphicProps>) {
    const { isDarkMode } = useTheme();
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const playbackProgressRef = useRef<HTMLDivElement | null>(null);
    // The crop container and the crop-time labels: their rendered pixel widths
    // and the end badge's live position drive the wrap decision (see
    // pickCropLabelPlacement), so they are measured instead of guessed from a
    // fixed fraction of the recording.
    const graphicRef = useRef<HTMLDivElement | null>(null);
    const startBadgeRef = useRef<HTMLSpanElement | null>(null);
    const stackedEndBadgeRef = useRef<HTMLSpanElement | null>(null);
    const endBadgeRef = useRef<HTMLSpanElement | null>(null);
    const clipPillRef = useRef<HTMLSpanElement | null>(null);
    const [cropLabelPlacement, setCropLabelPlacement] = useState<ClipLabelPlacement>('inline');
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
    // Last seek position (click or keyboard), so arrow keys move relative to
    // where the user last sought instead of always from the clip start.
    const [seekPosition, setSeekPosition] = useState<number | null>(null);
    // Non-drag band range (kHz) for the keyboard-operable Add/Remove controls
    // shown while a band tool is armed.
    const [bandLowKhz, setBandLowKhz] = useState('2');
    const [bandHighKhz, setBandHighKhz] = useState('4');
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

    // Keep the latest measurement reachable from the resize observer so
    // observing happens once while remeasuring still uses current positions.
    const measureCropLabelsRef = useRef<() => void>(() => {});

    // Measure only when the inputs to the wrap decision change: crop
    // geometry (startPercent/endPercent), label content (currentStart/
    // currentEnd), or the current placement (the end badge moves between
    // slots). Unrelated re-renders no longer re-read layout, and the
    // ResizeObserver below covers graphic-size changes. The end badge is
    // measured wherever it currently renders, so the decision recomputes
    // after a placement change and the labels unwrap as soon as the
    // handles are pulled apart.
    useLayoutEffect(() => {
        const measure = () => {
            const graphic = graphicRef.current;
            const startBadge = startBadgeRef.current;
            // Exactly one of the two end-badge slots renders; whichever is
            // mounted carries the end timestamp.
            const endBadge = endBadgeRef.current ?? stackedEndBadgeRef.current;
            const pill = clipPillRef.current;

            if (!graphic || !startBadge || !endBadge || !pill) {
                return;
            }

            const cropWidth = graphic.getBoundingClientRect().width * ((endPercent - startPercent) / 100);
            // The badge insets are in rem, which resolves against the root
            // font size.
            const rootRem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

            setCropLabelPlacement(pickCropLabelPlacement({
                cropWidth,
                badgeInset: 0.3 * rootRem,
                startWidth: startBadge.getBoundingClientRect().width,
                endWidth: endBadge.getBoundingClientRect().width,
                pillWidth: pill.getBoundingClientRect().width
            }));
        };

        measureCropLabelsRef.current = measure;
        measure();
    }, [cropLabelPlacement, currentEnd, currentStart, endPercent, startPercent]);

    useEffect(() => {
        const canvas = canvasRef.current;

        if (!canvas) {
            return;
        }

        const observer = new ResizeObserver(() => {
            drawRef.current();
            measureCropLabelsRef.current();
        });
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

        const cleanup = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', cancel);

            if (frame !== 0) {
                window.cancelAnimationFrame(frame);
                frame = 0;
            }
        };

        const finish = () => {
            cleanup();
            commitTrim(handle, latest);
        };

        // A cancelled gesture (browser takeover, interruption) never commits:
        // cancel any pending flush first, then drop the draft so the handles
        // return to the trim captured at pointer down.
        const cancel = () => {
            cleanup();
            setDraftTrim(null);
        };

        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', cancel);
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
        // never start a band. The graphic itself is also a slider (seek),
        // so only a nested slider counts here.
        const nestedSlider = target.closest('[role="slider"]');
        if (nestedSlider && nestedSlider !== event.currentTarget) {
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

        const nestedSlider = (event.target as HTMLElement).closest('[role="slider"]');
        if (nestedSlider && nestedSlider !== event.currentTarget) {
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
        setSeekPosition(fraction * recording.duration);
        seekRef.current(fraction * recording.duration);
    }, [activeBandTool, denoisingBusy, recording.duration]);

    // Clamped on read so a trim change can never leave the seek position
    // outside the current clip.
    const effectiveSeekPosition = seekPosition === null
        ? trimStart
        : Math.min(trimEnd, Math.max(trimStart, seekPosition));

    // Keyboard seek on the focused graphic: arrow keys move the preview
    // cursor by the same nudges as the trim sliders (Shift for large steps),
    // Home/End jump to the clip edges. Trim sliders keep their own keys, so
    // only handle events targeted at the graphic container itself.
    const handleGraphicKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget || activeBandTool || denoisingBusy || recording.duration === 0) {
            return;
        }

        const delta = event.shiftKey ? keyboardLargeNudgeSeconds : keyboardNudgeSeconds;
        const current = effectiveSeekPosition;
        let next: number;

        switch (event.key) {
            case 'ArrowLeft':
            case 'ArrowDown':
                next = current - delta;
                break;
            case 'ArrowRight':
            case 'ArrowUp':
                next = current + delta;
                break;
            case 'Home':
                next = trimStart;
                break;
            case 'PageUp':
                next = current + delta * 5;
                break;
            case 'PageDown':
                next = current - delta * 5;
                break;
            case 'End':
                next = trimEnd;
                break;
            default:
                return;
        }

        event.preventDefault();
        next = Math.min(trimEnd, Math.max(trimStart, next));
        setSeekPosition(next);
        seekRef.current(next);
    }, [activeBandTool, denoisingBusy, effectiveSeekPosition, recording.duration, trimEnd, trimStart]);

    // Non-drag band entry: apply the typed kHz range through the same
    // add/remove paths as a drag, so merges and splits behave identically.
    const applyBandRange = useCallback(() => {
        if (!activeBandTool || denoisingBusy) {
            return;
        }

        const { minHz, maxHz } = spectrogramFrequencyBounds(recording.buffer.sampleRate);
        const lowHz = Math.max(minHz, Math.min(maxHz, Number(bandLowKhz) * 1000));
        const highHz = Math.max(minHz, Math.min(maxHz, Number(bandHighKhz) * 1000));

        if (!Number.isFinite(lowHz) || !Number.isFinite(highHz) || highHz <= lowHz) {
            return;
        }

        if (activeBandTool === 'draw') {
            onKeepBandAdd(lowHz, highHz);
        } else {
            onRemoveBandRange(lowHz, highHz);
        }
    }, [activeBandTool, bandHighKhz, bandLowKhz, denoisingBusy, onKeepBandAdd, onRemoveBandRange, recording.buffer.sampleRate]);

    // One toggle per tool: arming one disarms the other, so the graphic is
    // never in two band modes at once and the drafts never leak between them.
    // The checkmark commits staged edits; leaving a mode keeps them staged for
    // the same editing session.
    const toggleBandTool = useCallback((tool: BandTool) => {
        setDraftBand(null);

        if (activeBandTool === tool) {
            if (pendingBandsDirty) {
                onApplyKeepBands();
            }

            setActiveBandTool(null);
            return;
        }

        setActiveBandTool(tool);
    }, [activeBandTool, onApplyKeepBands, pendingBandsDirty]);

    // Display-fraction geometry for the bands the user is currently editing.
    // Committed bands drive the denoise worker; `pendingBands` drives the
    // visible overlays so several staged edits can be reviewed before commit.
    // The top of the graphic is the highest analysed frequency, so a band's
    // high edge is its smaller fraction.
    const drawnBands = pendingBands.flatMap((band, index) => {
        const highFraction = scale.displayFractionAtFrequency(band.highHz);
        const lowFraction = scale.displayFractionAtFrequency(band.lowHz);

        if (highFraction === null || lowFraction === null) {
            return [];
        }

        return [{ id: `${band.id}-${index}`, top: Math.min(highFraction, lowFraction), bottom: Math.max(highFraction, lowFraction) }];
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
                        {activeBandTool === 'draw' ? <SquareCheckBig aria-hidden='true' /> : <SquarePlus aria-hidden='true' />}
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
                        {activeBandTool === 'erase' ? <SquareCheckBig aria-hidden='true' /> : <SquareMinus aria-hidden='true' />}
                    </button>
                    <div className={styles.bandMuteGroup} role='group' aria-label='Band mute strength'>
                        {denoiseIntensitySteps.map((intensity) => {
                            const IntensityIcon = denoiseIntensityIcon(intensity);
                            const isActive = denoiseIntensity === intensity;

                            return (
                                <button
                                    key={intensity}
                                    type='button'
                                    className={`${styles.bandMuteSegment} ${isActive ? styles.bandMuteSegmentActive : ''}`}
                                    aria-pressed={isActive}
                                    disabled={denoisingBusy}
                                    title={`Band mute: ${denoiseIntensityLabel(intensity)}`}
                                    aria-label={`Band mute: ${denoiseIntensityLabel(intensity)}`}
                                    onClick={() => onDenoiseIntensityChange(intensity)}
                                >
                                    <IntensityIcon aria-hidden='true' />
                                </button>
                            );
                        })}
                    </div>
                    {activeBandTool && (
                        <form
                            className={styles.bandRangeForm}
                            aria-label={activeBandTool === 'draw' ? 'Add a frequency band by range' : 'Remove a frequency band by range'}
                            onSubmit={(event) => {
                                event.preventDefault();
                                applyBandRange();
                            }}
                        >
                            <label>
                                Low (kHz)
                                <input
                                    type='number'
                                    inputMode='decimal'
                                    min={spectrogramFrequencyBounds(recording.buffer.sampleRate).minHz / 1000}
                                    max={spectrogramFrequencyBounds(recording.buffer.sampleRate).maxHz / 1000}
                                    step='0.5'
                                    value={bandLowKhz}
                                    disabled={denoisingBusy}
                                    onChange={(event) => setBandLowKhz(event.target.value)}
                                />
                            </label>
                            <label>
                                High (kHz)
                                <input
                                    type='number'
                                    inputMode='decimal'
                                    min={spectrogramFrequencyBounds(recording.buffer.sampleRate).minHz / 1000}
                                    max={spectrogramFrequencyBounds(recording.buffer.sampleRate).maxHz / 1000}
                                    step='0.5'
                                    value={bandHighKhz}
                                    disabled={denoisingBusy}
                                    onChange={(event) => setBandHighKhz(event.target.value)}
                                />
                            </label>
                            <button type='submit' disabled={denoisingBusy}>
                                {activeBandTool === 'draw' ? 'Add band' : 'Remove band'}
                            </button>
                        </form>
                    )}
                    <span className={styles.frequencyUnit}>{frequencyAxis.unit}</span>
                </div>
            </div>
            <div className={styles.spectrogramRow}>
                <div
                    ref={graphicRef}
                    className={`${styles.spectrogram} ${activeBandTool ? styles.spectrogramBandDrawing : ''}`}
                    role='group'
                    aria-label='Clip spectrogram with separate seek and trim controls'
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
                    <div
                        ref={playbackProgressRef}
                        className={`${styles.playbackProgress} ${isPlaying ? styles.playbackProgressVisible : ''}`}
                        role='slider'
                        tabIndex={0}
                        aria-label='Seek within clip (arrow keys)'
                        aria-valuemin={trimStart}
                        aria-valuemax={trimEnd}
                        aria-valuenow={effectiveSeekPosition}
                        aria-valuetext={formatTimestamp(effectiveSeekPosition)}
                        onKeyDown={handleGraphicKeyDown}
                    />
                    {/* Clip length between the two crop-line badges. The wrap
                        arrangement is recomputed from the measured labels on
                        every render (see pickCropLabelPlacement), so the pill
                        drops to a row below the badges exactly when it would
                        touch one, and lifts back the moment the handles are
                        pulled apart. Only once the two badges themselves would
                        touch does the end badge join the stack in the start
                        handle, aligning all three timestamps under the start
                        time. */}
                    <div
                        className={`${styles.clipTimeLabel} ${cropLabelPlacement === 'inline' ? '' : styles.clipTimeLabelBelow} ${cropLabelPlacement === 'stacked' ? styles.clipTimeLabelStacked : ''}`}
                        style={{
                            left: `${startPercent}%`,
                            width: `${Math.max(0, endPercent - startPercent)}%`
                        }}
                        aria-hidden='true'
                    >
                        <span className={styles.clipTimeLabelPill} ref={clipPillRef}><TimeLabel seconds={clipSeconds} /></span>
                    </div>
                    {/* The regions outside the keep bands are dimmed whenever
                        a band tool is armed (so a drag reads as "keep this,
                        drop that") or the band mute is on (so the retained
                        strips stay normal colour while the rest matches the
                        intensity: half-strength at 50%, full at 100%). */}
                    {displayGaps(drawnBands).map((gap, index) => (
                        <div
                            key={`gap-${index}`}
                            className={`${styles.bandDimMask} ${denoiseIntensity === 0.5 ? styles.bandDimMaskPartial : ''} ${denoiseIntensity === 1 ? styles.bandDimMaskFull : ''}`}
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
                            className={`${styles.keepBand} ${activeBandTool === 'draw' || activeBandTool === 'erase' ? styles.keepBandActive : ''}`}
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
                        <span className={`${styles.trimBadge} ${styles.trimBadgeStart}`} ref={startBadgeRef} aria-hidden='true'><TimeLabel seconds={currentStart} /></span>
                        <SkipBack className={styles.trimIcon} aria-hidden='true' />
                        {/* Narrowest crop: stack the end badge in the start
                            handle so all three timestamps align under it. */}
                        {cropLabelPlacement === 'stacked' && (
                            <span className={`${styles.trimBadge} ${styles.trimBadgeBelow}`} ref={stackedEndBadgeRef} aria-hidden='true'><TimeLabel seconds={currentEnd} /></span>
                        )}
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
                        {cropLabelPlacement !== 'stacked' && (
                            <span className={`${styles.trimBadge} ${styles.trimBadgeEnd}`} ref={endBadgeRef} aria-hidden='true'><TimeLabel seconds={currentEnd} /></span>
                        )}
                        <SkipForward className={styles.trimIcon} aria-hidden='true' />
                    </div>
                    {denoisingBusy && (
                        <div className={styles.denoiseOverlay} role='status' aria-live='polite'>
                            <Loader className={styles.denoiseSpinner} aria-hidden='true' />
                            <span>{denoiseIntensity > 0 ? 'Applying band mute…' : 'Updating clip…'}</span>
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
                    {/* The drawn bands light up their covered range on the
                        scale, with the stop frequency at the band's top edge
                        and the start frequency at its bottom edge. Both the
                        shade and the edges recalculate as bands are staged. */}
                    {frequencyAxis.bandLabels.map((label) => (
                        <div key={label.bandId} className={styles.bandAxisLabel} aria-hidden='true'>
                            <div
                                className={styles.bandAxisLabelShade}
                                style={{
                                    top: `${label.topOffset}%`,
                                    height: `${Math.max(0, label.bottomOffset - label.topOffset)}%`
                                }}
                            />
                            <span
                                className={styles.bandAxisLabelEdge}
                                style={{
                                    top: `${label.topOffset}%`,
                                    transform: label.topOffset <= 2 ? 'translateY(0)' : label.topOffset >= 98 ? 'translateY(-100%)' : 'translateY(-50%)'
                                }}
                            >
                                {label.stopText}
                            </span>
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