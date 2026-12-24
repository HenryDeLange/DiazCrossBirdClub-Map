import { spectrogramFrequencyAtTopFraction, spectrogramFrequencyBounds, spectrogramFrequencyTopFraction } from './audioProcessing';
import type { FrequencyRange } from './audioProcessing';

// The spectrogram's frequency axis is the log layout of the analysed range
// reshaped by a fixed "bird call" warp: most calls live in 1-6 kHz (2-4 kHz
// most common) and occasionally reach above 8 kHz, so that band gets the
// largest share of the display height while the sub-kHz rumble and the
// 10-24 kHz extremes stay visible but compressed. The warp is a smooth
// piecewise-linear curve through fixed control points (no hard cut-offs), and
// it is not adjustable. The analysed range is always shown in full — the
// noise reduction keeps drawn frequency bands audible instead of cropping the
// display — so a blocked range never removes ticks from the scale; the
// segment machinery below stays for the scale's public API and future needs.

// Control points of the warp: a frequency and the display fraction it should
// sit at, where 0 is the top edge and 1 the bottom edge. Together with the
// implicit endpoints (the highest analysed frequency at the top edge, the
// lowest at the bottom edge) they describe the compressed-stretched-compressed
// arch: gentle slopes at both extremes, the stretch peak across 1-6 kHz.
// Frequencies outside the analysed range are dropped, so the same shape adapts
// to any sample rate.
const warpControlPoints: Array<{ hz: number; displayFraction: number }> = [
    { hz: 12000, displayFraction: 0.082 },
    { hz: 8000, displayFraction: 0.145 },
    { hz: 6000, displayFraction: 0.2 },
    { hz: 4000, displayFraction: 0.36 },
    { hz: 2000, displayFraction: 0.64 },
    { hz: 1000, displayFraction: 0.82 }
];

// Below this share of the full log range kept after blocking, the crop is
// treated as a user error (everything blocked) and the full range is shown.
const minimumKeptFraction = 0.05;

export type KeptSegment = {
    lowHz: number;
    highHz: number;
    // Log-row fractions of the segment edges (xLow > xHigh: y grows downwards).
    xLow: number;
    xHigh: number;
    // Log width of the segment in the unwarped layout.
    logWidth: number;
    // Share of the kept display width this segment occupies, and where it
    // starts (both in unwarped 0..1 display space, top to bottom).
    uStart: number;
    uWidth: number;
    // Display interval after the warp, 0 = top edge, 1 = bottom edge.
    displayTop: number;
    displayBottom: number;
};

export type SpectrogramScale = {
    // Highest and lowest frequencies that stay visible.
    topHz: number;
    bottomHz: number;
    segments: KeptSegment[];
    // Displayed position (0 = top, 1 = bottom) of a kept frequency, or null
    // when the frequency falls inside a blocked range.
    displayFractionAtFrequency: (hertz: number) => number | null;
    // Inverse of the full display mapping: frequency under a displayed 0..1
    // position. Used by the band-drawing gesture to turn a drag on the graphic
    // back into frequencies.
    frequencyAtDisplayFraction: (displayFraction: number) => number;
    // Inverse of the warp: unwarped display position for a displayed one, used
    // to resample the source rows onto the warped layout.
    unwarp: (displayFraction: number) => number;
};

// Builds the piecewise-linear warp through the fixed control points plus the
// implicit endpoints (top edge: highest analysed frequency at v = 0; bottom
// edge: lowest at v = 1). Both u (log position) and v (display position) grow
// downwards, so the curve is strictly increasing everywhere: it stays smooth,
// never crops, and has an exact inverse. Control points outside the analysed
// range or out of order with a previous point are dropped, so odd sample rates
// still yield a valid layout.
function buildBirdCallWarp(sampleRate: number): { warp: (u: number) => number; unwarp: (v: number) => number } {
    const { minHz, maxHz } = spectrogramFrequencyBounds(sampleRate);
    const points: Array<{ u: number; v: number }> = [{ u: 0, v: 0 }];

    for (const control of warpControlPoints) {
        if (control.hz > minHz && control.hz < maxHz) {
            points.push({ u: spectrogramFrequencyTopFraction(control.hz, sampleRate), v: control.displayFraction });
        }
    }

    points.push({ u: 1, v: 1 });

    const ordered: Array<{ u: number; v: number }> = [];

    for (const point of points) {
        const previous = ordered[ordered.length - 1];

        if (!previous || (point.u > previous.u + 1e-6 && point.v > previous.v)) {
            ordered.push(point);
        }
    }

    const warp = (u: number): number => {
        const clamped = Math.max(0, Math.min(1, u));

        for (let index = 1; index < ordered.length; index += 1) {
            const next = ordered[index];

            if (clamped <= next.u) {
                const previous = ordered[index - 1];
                const span = next.u - previous.u;

                return span > 0
                    ? previous.v + ((clamped - previous.u) / span) * (next.v - previous.v)
                    : next.v;
            }
        }

        return 1;
    };

    const unwarp = (v: number): number => {
        const clamped = Math.max(0, Math.min(1, v));

        for (let index = 1; index < ordered.length; index += 1) {
            const next = ordered[index];

            if (clamped <= next.v) {
                const previous = ordered[index - 1];
                const span = next.v - previous.v;

                return span > 0
                    ? previous.u + ((clamped - previous.v) / span) * (next.u - previous.u)
                    : next.u;
            }
        }

        return 1;
    };

    return { warp, unwarp };
}

// Complement of the blocked ranges inside the analysed range, as frequency
// segments ascending from the low edge.
function keptSegments(minHz: number, maxHz: number, blocked: FrequencyRange[]): Array<{ lowHz: number; highHz: number }> {
    const clamped = blocked
        .map((range) => ({ lowHz: Math.max(minHz, Math.min(range.lowHz, range.highHz)), highHz: Math.min(maxHz, Math.max(range.lowHz, range.highHz)) }))
        .filter((range) => range.highHz > range.lowHz)
        .sort((first, second) => first.lowHz - second.lowHz);

    const segments: Array<{ lowHz: number; highHz: number }> = [];
    let cursor = minHz;

    for (const range of clamped) {
        if (range.lowHz > cursor) {
            segments.push({ lowHz: cursor, highHz: range.lowHz });
        }

        cursor = Math.max(cursor, range.highHz);
    }

    if (cursor < maxHz) {
        segments.push({ lowHz: cursor, highHz: maxHz });
    }

    return segments;
}

export function buildSpectrogramScale(sampleRate: number, blocked: FrequencyRange[]): SpectrogramScale {
    const { minHz, maxHz } = spectrogramFrequencyBounds(sampleRate);
    const { warp, unwarp } = buildBirdCallWarp(sampleRate);

    const build = (ranges: FrequencyRange[]): { segments: KeptSegment[]; topHz: number; bottomHz: number } => {
        const kept: KeptSegment[] = keptSegments(minHz, maxHz, ranges).map((segment) => ({
            ...segment,
            xLow: 0,
            xHigh: 0,
            logWidth: 0,
            uStart: 0,
            uWidth: 0,
            displayTop: 0,
            displayBottom: 0
        }));
        let total = 0;

        for (const segment of kept) {
            segment.xHigh = spectrogramFrequencyTopFraction(segment.highHz, sampleRate);
            segment.xLow = spectrogramFrequencyTopFraction(segment.lowHz, sampleRate);
            segment.logWidth = segment.xLow - segment.xHigh;
            total += segment.logWidth;
        }

        // Order top (highest frequency) to bottom so the display reads like the
        // spectrogram itself, then hand out shares of the kept width.
        const topDown = [...kept].sort((first, second) => second.highHz - first.highHz);
        let uCursor = 0;

        for (const segment of topDown) {
            segment.uWidth = total > 0 ? segment.logWidth / total : 0;
            segment.uStart = uCursor;
            uCursor += segment.uWidth;
        }

        return {
            segments: topDown,
            topHz: topDown.length > 0 ? topDown[0].highHz : maxHz,
            bottomHz: topDown.length > 0 ? topDown[topDown.length - 1].lowHz : minHz
        };
    };

    let built = build(blocked);

    if (built.segments.length === 0 || built.segments.every((segment) => segment.logWidth < 1e-9)) {
        // Everything blocked (or degenerate ranges): show the full range rather
        // than an empty graphic.
        built = build([]);
    } else {
        // A crop keeping almost nothing is unhelpful too; fall back to the
        // full range.
        const keptTotal = built.segments.reduce((sum, segment) => sum + segment.logWidth, 0);
        const fullRange = spectrogramFrequencyTopFraction(minHz, sampleRate) - spectrogramFrequencyTopFraction(maxHz, sampleRate);

        if (fullRange > 0 && keptTotal / fullRange < minimumKeptFraction) {
            built = build([]);
        }
    }

    for (const segment of built.segments) {
        segment.displayTop = warp(segment.uStart);
        segment.displayBottom = warp(segment.uStart + segment.uWidth);
    }

    const displayFractionAtFrequency = (hertz: number): number | null => {
        let u = 0;

        for (const segment of built.segments) {
            if (hertz >= segment.lowHz && hertz <= segment.highHz) {
                const x = spectrogramFrequencyTopFraction(hertz, sampleRate);
                const position = segment.logWidth > 0 ? (x - segment.xHigh) / segment.logWidth : 0;

                return warp(u + position * segment.uWidth);
            }

            u += segment.uWidth;
        }

        return null;
    };

    // Inverse of the whole display pipeline: a displayed 0..1 position is
    // unwarped into log-row space, then mapped back to the frequency whose log
    // row sits at that position.
    const frequencyAtDisplayFraction = (displayFraction: number): number => {
        const u = unwarp(displayFraction);
        let uCursor = 0;

        for (const segment of built.segments) {
            if (u <= uCursor + segment.uWidth) {
                const position = segment.uWidth > 0 ? (u - uCursor) / segment.uWidth : 0;
                const x = segment.logWidth > 0
                    ? segment.xHigh + Math.max(0, Math.min(1, position)) * segment.logWidth
                    : segment.xHigh;

                return spectrogramFrequencyAtTopFraction(x, sampleRate);
            }

            uCursor += segment.uWidth;
        }

        return built.bottomHz;
    };

    return {
        topHz: built.topHz,
        bottomHz: built.bottomHz,
        segments: built.segments,
        displayFractionAtFrequency,
        frequencyAtDisplayFraction,
        unwarp
    };
}