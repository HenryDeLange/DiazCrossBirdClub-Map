import { spectrogramFrequencyBounds } from './audioProcessing';
import type { FrequencyRange } from './audioProcessing';
import type { SpectrogramScale } from './spectrogramScale';
import type { BandScaleLabel, DenoiseIntensity, FrequencyAxis, FrequencyLabel, KeepBand } from './audioTypes';

// Clip settings shared across the editor hook and its controls.
export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

export const minClipSeconds = 0.1;
export const keyboardNudgeSeconds = 0.1;
export const keyboardLargeNudgeSeconds = 1;
export const maxGainPercent = 400;
export const gainStepPercent = 10;

// The band mute cycles through three fixed strengths — off, half (50%), and
// full (100%) — through one header button; coarse steps keep the worker cache
// to a predictable handful of entries. Strength 0 passes the audio through
// untouched. Adding the first band to the selection switches the strength on
// at half automatically.
export const denoiseIntensitySteps: ReadonlyArray<DenoiseIntensity> = [0, 0.5, 1];

export function denoiseIntensityNext(intensity: DenoiseIntensity): DenoiseIntensity {
    return denoiseIntensitySteps[(denoiseIntensitySteps.indexOf(intensity) + 1) % denoiseIntensitySteps.length];
}

export function denoiseIntensityLabel(intensity: DenoiseIntensity): string {
    return intensity === 0 ? 'Off' : intensity === 0.5 ? 'Half (50%)' : 'Full (100%)';
}

// Denoising keeps the frequency bands the user drew on the spectrogram and
// attenuates everything outside them, so the worker receives the complement of
// the drawn bands. Bands are clamped to the analysed range (drawing already
// merges overlaps, so no region is ever covered twice). The complement runs
// over the analysed range only: frequencies below/above it are never produced
// by the spectrogram. With no band inside the analysed range nothing is
// blocked, so the audio passes through untouched.
export function blockedRangesOutsideKeepBands(keepBands: ReadonlyArray<KeepBand>, sampleRate: number): FrequencyRange[] {
    if (keepBands.length === 0) {
        return [];
    }

    const { minHz, maxHz } = spectrogramFrequencyBounds(sampleRate);
    const clamped = keepBands
        .map((band) => ({
            lowHz: Math.max(minHz, Math.min(band.lowHz, band.highHz)),
            highHz: Math.min(maxHz, Math.max(band.lowHz, band.highHz))
        }))
        .filter((band) => band.highHz > band.lowHz)
        .sort((first, second) => first.lowHz - second.lowHz);

    // Nothing lands inside the analysed range (only reachable if a band was
    // drawn before the scale existed): treat it like no bands at all instead of
    // blocking the whole clip.
    if (clamped.length === 0) {
        return [];
    }

    const blocked: FrequencyRange[] = [];
    let cursor = minHz;

    for (const band of clamped) {
        if (band.lowHz > cursor) {
            blocked.push({ lowHz: cursor, highHz: band.lowHz });
        }

        // Advances monotonically so overlapping or nested bands never produce
        // a negative-width gap or re-block an already kept region.
        cursor = Math.max(cursor, band.highHz);
    }

    if (cursor < maxHz) {
        blocked.push({ lowHz: cursor, highHz: maxHz });
    }

    return blocked;
}

// Adds a drawn band to the set, merging it with every existing band it
// touches so overlapping or adjacent bands become a single keep range. Bands
// keep their order (the new range takes the first merged band's slot), so
// overlays never jump around when a draw lands beside them. The result is
// sorted by lowHz and invariant: no two bands overlap.
export function mergeKeepBands(keepBands: ReadonlyArray<KeepBand>, lowHz: number, highHz: number): KeepBand[] {
    const merged: Array<{ lowHz: number; highHz: number }> = [];
    const low = Math.min(lowHz, highHz);
    const high = Math.max(lowHz, highHz);
    let absorbed = false;

    for (const band of keepBands) {
        if (band.highHz < low || band.lowHz > high) {
            merged.push({ lowHz: band.lowHz, highHz: band.highHz });
        } else if (merged.length === 0 || merged[merged.length - 1].highHz < band.lowHz) {
            merged.push({ lowHz: Math.min(band.lowHz, low), highHz: Math.max(band.highHz, high) });
            absorbed = true;
        } else {
            const last = merged[merged.length - 1];
            last.lowHz = Math.min(last.lowHz, band.lowHz, low);
            last.highHz = Math.max(last.highHz, band.highHz, high);
            absorbed = true;
        }
    }

    // No existing band overlapped the draw, so the draw stands on its own.
    if (!absorbed) {
        merged.push({ lowHz: low, highHz: high });
    }

    return merged
        .sort((first, second) => first.lowHz - second.lowHz)
        .map((band, index) => ({ id: `keep-${index}`, lowHz: band.lowHz, highHz: band.highHz }));
}

// Cuts every drawn band that intersects the erased range: a band fully inside
// the cut disappears, one straddling an edge is trimmed to the part outside
// it, and one spanning the cut splits into two bands. Returns null when the
// cut touches no band so callers can bail out without re-rendering.
export function subtractRangesFromKeepBands(keepBands: ReadonlyArray<KeepBand>, lowHz: number, highHz: number): KeepBand[] | null {
    const cutLow = Math.min(lowHz, highHz);
    const cutHigh = Math.max(lowHz, highHz);

    if (cutHigh <= cutLow || keepBands.length === 0) {
        return null;
    }

    let changed = false;
    const remaining: Array<{ lowHz: number; highHz: number }> = [];

    for (const band of keepBands) {
        if (band.highHz <= cutLow || band.lowHz >= cutHigh) {
            remaining.push({ lowHz: band.lowHz, highHz: band.highHz });
            continue;
        }

        changed = true;

        if (band.lowHz < cutLow) {
            remaining.push({ lowHz: band.lowHz, highHz: cutLow });
        }

        if (band.highHz > cutHigh) {
            remaining.push({ lowHz: cutHigh, highHz: band.highHz });
        }
    }

    return changed
        ? remaining
            .sort((first, second) => first.lowHz - second.lowHz)
            .map((band, index) => ({ id: `keep-${index}`, lowHz: band.lowHz, highHz: band.highHz }))
        : null;
}

const hertzPerKilohertz = 1000;

// One edge of a keep band's frequency range, formatted for the scale labels.
// Round kHz values drop the decimal entirely, so the labels fit the narrow
// scale column.
function formatKeepBandEdge(hz: number): string {
    const value = hz / hertzPerKilohertz;

    return String(Number(value.toFixed(value >= 1 ? 1 : 2)));
}

// Range label for a drawn keep band (e.g. `550 Hz-1.8 kHz`), shown across the
// band's middle on the scale column. Sub-kHz edges keep two decimals so a
// narrow low band still reads distinctly.
export function formatKeepBandLabel(lowHz: number, highHz: number): string {
    return `${formatKeepBandEdge(lowHz)}-${formatKeepBandEdge(highHz)} kHz`;
}

export function formatTimestamp(seconds: number): string {
    const wholeSeconds = Math.floor(seconds);
    const minutes = Math.floor(wholeSeconds / 60);

    return `${minutes}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}

// The same "m:ss" text split so labels can render the leading single decimal
// digit muted (e.g. `0:05` plus `.3`), while plain text consumers keep using
// formatTimestamp.
export function splitTimestamp(seconds: number): { whole: string; fraction: string } {
    const safeSeconds = Math.max(0, seconds);
    const wholeSeconds = Math.floor(safeSeconds);
    const minutes = Math.floor(wholeSeconds / 60);
    const tenth = Math.min(9, Math.floor((safeSeconds - wholeSeconds) * 10));

    return {
        whole: `${minutes}:${String(wholeSeconds % 60).padStart(2, '0')}`,
        fraction: `.${tenth}`
    };
}

// Saved clip timestamps use dash-separated clock fields (e.g.
// `2026-12-23_13-41-04`) since colons are illegal on some file systems.
export function formatSaveTimestamp(date: Date): string {
    const pad = (value: number): string => String(value).padStart(2, '0');
    const datePart = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const timePart = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;

    return `${datePart}_${timePart}`;
}

// File name of the downloaded clip for a finished recording.
export function clipFileName(finishedAt: Date): string {
    return `${formatSaveTimestamp(finishedAt)}_bird_call.wav`;
}

// The spectrogram's vertical axis is the fixed bird-call log warp over the full
// analysed range (see spectrogramScale). Candidates are picked from the top down
// and any landing too close to the one before it is dropped, which keeps the
// scale readable without measuring the element. The visible ceiling and floor
// always get a label. Tick marks and labels are added or removed as the
// available space changes.
// Candidates in preference order: the whole-kHz 1/2/2.5/5 grids first so the
// bird-call anchors (1 and 5 kHz labels, 8 kHz on the 2000/1000 grid) stay on
// the scale, then the finer sub-kHz steps as fallbacks for displayed ranges
// narrow enough to need them.
const frequencyStepCandidatesHz = [1000, 2000, 2500, 5000, 10000, 20000, 10, 20, 25, 50, 100, 200, 250, 500];
const maxFrequencyTicks = 14;
const frequencyTickSpacingPercent = 4.5;

function formatFrequencyTick(hertz: number, inKilohertz: boolean, stepHz: number): string {
    if (!inKilohertz) {
        return String(Math.round(hertz));
    }

    const value = hertz / hertzPerKilohertz;

    // When the step is finer than a whole kHz, keep the decimals that step
    // needs so neighbouring ticks do not render identically.
    const neededDecimals = stepHz < hertzPerKilohertz ? (stepHz >= 100 ? 1 : 2) : 0;

    return String(Number(value.toFixed(neededDecimals)));
}

// Lays out the tick list for one step: ticks are placed at fixed frequency
// multiples (1000/2000/2500/...), then positioned through the scale so they
// follow the warp.
function buildTicksForStep(
    scale: SpectrogramScale,
    topHz: number,
    bottomHz: number,
    stepHz: number,
    inKilohertz: boolean
): FrequencyLabel[] {
    const candidates: FrequencyLabel[] = [];

    for (let hz = Math.ceil(bottomHz / stepHz) * stepHz; hz < topHz; hz += stepHz) {
        const offset = scale.displayFractionAtFrequency(hz);

        if (offset === null) {
            continue;
        }

        const text = formatFrequencyTick(hz, inKilohertz, stepHz);

        if (text === '0') {
            continue;
        }

        candidates.push({ offset: offset * 100, text });
    }

    // Highest frequency first (smallest offset), keeping only ticks far enough
    // apart to stay legible.
    candidates.sort((first, second) => first.offset - second.offset);
    const ticks: FrequencyLabel[] = [{ offset: 0, text: formatFrequencyTick(topHz, inKilohertz, stepHz) }];
    let lastOffset = 0;

    for (const candidate of candidates) {
        if (candidate.offset - lastOffset < frequencyTickSpacingPercent) {
            continue;
        }

        ticks.push(candidate);
        lastOffset = candidate.offset;
    }

    // The floor label is always kept so the bottom of the axis is readable;
    // drop any inner tick that would collide with it.
    if (ticks.length > 1 && ticks[ticks.length - 1].offset > 100 - frequencyTickSpacingPercent) {
        ticks.pop();
    }

    ticks.push({ offset: 100, text: formatFrequencyTick(bottomHz, inKilohertz, stepHz) });

    return ticks;
}

export function buildFrequencyAxis(scale: SpectrogramScale, sampleRate: number): FrequencyAxis {
    const topHz = scale.topHz;
    const bottomHz = scale.bottomHz;
    const { maxHz } = spectrogramFrequencyBounds(sampleRate);
    const inKilohertz = maxHz >= hertzPerKilohertz;

    // Pick the first step candidate whose laid-out tick list fits within the
    // cap. Counting the actual laid-out ticks (after the warp spreads the
    // candidates and the spacing filter drops crowded ones) instead of a raw
    // frequency-span estimate is what keeps the bird-call anchors on the
    // scale: 1 and 5 kHz land on every whole-kHz grid and fit comfortably,
    // while the span rule would skip to a coarse grid the warp then strips
    // down to bare edge labels.
    // Fallback (no candidate fits): the coarsest grid gives the fewest ticks.
    let stepHz = 20000;

    for (const candidate of frequencyStepCandidatesHz) {
        if (buildTicksForStep(scale, topHz, bottomHz, candidate, inKilohertz).length <= maxFrequencyTicks) {
            stepHz = candidate;
            break;
        }
    }

    return {
        unit: inKilohertz ? 'kHz' : 'Hz',
        ticks: buildTicksForStep(scale, topHz, bottomHz, stepHz, inKilohertz),
        bandLabels: []
    };
}

// Smallest band height (share of the graphic) whose middle can still hold the
// range label without touching the edge labels.
const bandRangeLabelMinFraction = 0.045;

// Frequency edge labels for the drawn keep bands, placed on the scale column
// beside the spectrogram: each band gets its stop (high edge) and start (low
// edge) labels aligned with the band's edges on the scale, plus the range
// label across its middle when the band is tall enough to hold it. Bands in
// the same edge zone collapse to one label (their edges coincide there), and
// the range label is dropped when it would overlap either edge label.
export function buildBandScaleLabels(scale: SpectrogramScale, keepBands: ReadonlyArray<KeepBand>): BandScaleLabel[] {
    // Tallest band per edge zone, so coinciding edges pick the widest range.
    const topByZone = new Map<number, { band: KeepBand; offset: number }>();
    const bottomByZone = new Map<number, { band: KeepBand; offset: number }>();

    for (const band of keepBands) {
        const top = scale.displayFractionAtFrequency(band.highHz);
        const bottom = scale.displayFractionAtFrequency(band.lowHz);

        if (top === null || bottom === null || bottom <= top) {
            continue;
        }

        const existing = topByZone.get(top);

        if (!existing || band.highHz - band.lowHz > existing.band.highHz - existing.band.lowHz) {
            topByZone.set(top, { band, offset: top });
        }

        const lower = bottomByZone.get(bottom);

        if (!lower || band.highHz - band.lowHz > lower.band.highHz - lower.band.lowHz) {
            bottomByZone.set(bottom, { band, offset: bottom });
        }
    }

    const labels = [
        ...[...topByZone.values()].map((entry) => ({ band: entry.band, offset: entry.offset })),
        ...[...bottomByZone.values()].map((entry) => ({ band: entry.band, offset: entry.offset }))
    ].sort((first, second) => first.offset - second.offset);

    // Drop edge labels closer together than a two-line label (1.4% of the
    // graphic height). Entries carry display fractions, so the spacing is in
    // the same 0..1 units. A label that collides with an earlier one loses
    // when it belongs to the same band or to a narrower band; a wider band
    // replaces the label it collides with and is then checked against the
    // labels before it again.
    const minSpacing = 0.014;
    const kept: Array<{ band: KeepBand; offset: number }> = [];

    for (const entry of labels) {
        const entryWidth = entry.band.highHz - entry.band.lowHz;
        let previous = kept[kept.length - 1];

        while (previous && entry.offset - previous.offset < minSpacing) {
            const previousWidth = previous.band.highHz - previous.band.lowHz;

            if (previous.band === entry.band || entryWidth <= previousWidth) {
                break;
            }

            kept.pop();
            previous = kept[kept.length - 1];
        }

        if (previous && entry.offset - previous.offset < minSpacing) {
            continue;
        }

        kept.push(entry);
    }

    return kept.map(({ band, offset }) => {
        const top = scale.displayFractionAtFrequency(band.highHz) ?? offset;
        const bottom = scale.displayFractionAtFrequency(band.lowHz) ?? offset;
        const fraction = bottom - top;

        return {
            bandId: band.id,
            topOffset: top * 100,
            bottomOffset: bottom * 100,
            midOffset: ((top + bottom) / 2) * 100,
            stopText: formatKeepBandEdge(band.highHz),
            startText: formatKeepBandEdge(band.lowHz),
            rangeText: fraction >= bandRangeLabelMinFraction ? formatKeepBandLabel(band.lowHz, band.highHz) : ''
        };
    });
}

// Volume is applied to the clip when it is played or exported, so it is
// deliberately not part of the denoise cache key (it never changes the
// denoised signal, only its level). The blocked ranges (derived from the drawn
// keep bands) are part of the key because they change what the worker returns.
export function denoiseCacheKey(startSeconds: number, endSeconds: number, intensity: number, blockedBands: FrequencyRange[]): string {
    const bands = blockedBands
        .map((band) => `${Math.round(band.lowHz)}-${Math.round(band.highHz)}`)
        .sort()
        .join(',');

    return `${startSeconds.toFixed(3)}:${endSeconds.toFixed(3)}:${intensity.toFixed(2)}:${bands}`;
}

export function describeMicError(error: unknown): string {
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

// The Permissions API does not cover "microphone" everywhere, so treat missing
// support and failures as "unknown".
export async function queryMicrophonePermission(): Promise<PermissionState | 'unknown'> {
    if (typeof navigator.permissions?.query !== 'function') {
        return 'unknown';
    }

    try {
        const permission = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        return permission.state;
    } catch {
        return 'unknown';
    }
}

export function isStandaloneApp(): boolean {
    return window.matchMedia('(display-mode: standalone)').matches
        || window.matchMedia('(display-mode: minimal-ui)').matches;
}

export function isAndroidDevice(): boolean {
    return /Android/i.test(navigator.userAgent);
}