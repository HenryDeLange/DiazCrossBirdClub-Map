import type { Spectrogram } from './audioProcessing';

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'processing' | 'ready';
export type PermissionDialog = 'explanation' | 'blocked' | null;
export type TrimHandleName = 'start' | 'end';
// Fixed noise-reduction strengths offered by the denoise toggle.
export type DenoisePresetName = 'off' | 'low' | 'medium' | 'high';

export type Recording = {
    // Unique per capture; clip settings, denoise results, and previews are
    // tagged with it so a new recording never inherits the previous session.
    id: number;
    buffer: AudioBuffer;
    spectrogram: Spectrogram;
    duration: number;
    // When the capture finished; saved clip file names are stamped with it so
    // the name matches the moment the recording ended, not the download time.
    finishedAt: Date;
};

export type ClipView = {
    key: string;
    // True when the view was built from the denoise pipeline output; a raw
    // re-sampled copy of the selection is never published as an overlay.
    denoised: boolean;
    spectrogram: Spectrogram;
};

export type FrequencyLabel = {
    // Vertical position from the top edge of the spectrogram, in percent.
    offset: number;
    text: string;
};

export type FrequencyAxis = {
    // Unit shared by every tick, rendered once above the spectrogram.
    unit: string;
    ticks: FrequencyLabel[];
};