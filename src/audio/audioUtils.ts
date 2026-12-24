import { spectrogramFrequencyBounds } from './audioProcessing';
import type { FrequencyRange } from './audioProcessing';
import type { SpectrogramScale } from './spectrogramScale';
import type { DenoisePresetName, FrequencyAxis, FrequencyLabel } from './audioTypes';

// Clip settings shared across the editor hook and its controls.
export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

export const minClipSeconds = 0.1;
export const keyboardNudgeSeconds = 0.1;
export const keyboardLargeNudgeSeconds = 1;
export const maxGainPercent = 400;
export const gainStepPercent = 10;

// Noise reduction is deliberately fixed-preset, not a free slider: the audible
// difference between settings is coarse, and presets keep the worker cache to a
// predictable handful of entries. The `off` preset skips the worker entirely.
export const denoisePresets: Array<{ value: DenoisePresetName; label: string; intensity: number }> = [
    { value: 'off', label: 'Off', intensity: 0 },
    { value: 'low', label: 'Low', intensity: 0.3 },
    { value: 'medium', label: 'Medium', intensity: 0.6 },
    { value: 'high', label: 'High', intensity: 1 }
];

// Denoising blocks whole frequency bands instead of estimating a noise floor,
// so the user can turn off everything below ~0.5 kHz, above ~5 kHz, or any
// combination. Edges sit on a 0.5k grid and follow where bird calls are
// usually not: rumble and traffic on the outside, mid-range traffic in between.
// The top band's upper edge is clamped to Nyquist by the filter and the crop,
// so one constant works for any sample rate.
const formatBandRange = (range: FrequencyRange): string => {
    const formatHz = (hz: number): string => hz >= 1000 ? `${hz / 1000}k` : String(hz);

    return `${formatHz(range.lowHz)}-${formatHz(range.highHz)} Hz`;
};

export const narrowBands: Array<{ id: string; label: string; range: FrequencyRange }> = [
    { id: 'rumble', label: 'Rumble', range: { lowHz: 0, highHz: 500 } },
    { id: 'mid-low', label: 'Mid-low', range: { lowHz: 500, highHz: 1500 } },
    { id: 'mid', label: 'Mid', range: { lowHz: 1500, highHz: 2500 } },
    { id: 'mid-high', label: 'Mid-high', range: { lowHz: 2500, highHz: 5000 } },
    { id: 'upper', label: 'Upper', range: { lowHz: 5000, highHz: 24000 } }
].map((band) => ({ ...band, label: `${band.label} (${formatBandRange(band.range)})` }));

// Bands blocked by default: everything below 0.5 kHz and above 5 kHz, leaving
// the 0.5-5 kHz band normal calls live in. The user can toggle each band back
// on.
export const defaultBlockedBands: string[] = ['rumble', 'upper'];

export function denoisePresetIntensity(value: DenoisePresetName): number {
    const preset = denoisePresets.find((entry) => entry.value === value);

    return preset ? preset.intensity : 0;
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

// The spectrogram's vertical axis is the fixed bird-call log warp with the
// optional band-crop applied on top (see spectrogramScale), so tick positions
// vary with the visible range. Candidates are picked from the top down and any
// landing too close to the one before it is dropped, which keeps the scale
// readable without measuring the element. The visible ceiling and floor always
// get a label. Tick marks and labels are added or removed as the available
// space changes.
const frequencyStepCandidatesHz = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000];
const maxFrequencyTicks = 14;
const frequencyTickSpacingPercent = 4.5;
const hertzPerKilohertz = 1000;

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

export function buildFrequencyAxis(scale: SpectrogramScale, sampleRate: number): FrequencyAxis {
    const topHz = scale.topHz;
    const bottomHz = scale.bottomHz;
    const { maxHz } = spectrogramFrequencyBounds(sampleRate);
    const inKilohertz = maxHz >= hertzPerKilohertz;
    const rangeSpan = topHz - bottomHz;

    // Pick the largest step that keeps the tick count within the cap, preferring
    // whole steps of 1/2/2.5/5 so labels stay clean.
    let stepHz = frequencyStepCandidatesHz[frequencyStepCandidatesHz.length - 1];

    for (const candidate of frequencyStepCandidatesHz) {
        if (rangeSpan / candidate <= maxFrequencyTicks) {
            stepHz = candidate;
            break;
        }
    }

    // Ticks are placed at fixed frequency multiples (10/20/25/50/100...), then
    // positioned through the scale so they move with the warp and crop.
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

    return { unit: inKilohertz ? 'kHz' : 'Hz', ticks };
}

// Volume is applied to the clip when it is played or exported, so it is
// deliberately not part of the denoise cache key (it never changes the
// denoised signal, only its level). The blocked bands are part of the key
// because they change what the worker returns.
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