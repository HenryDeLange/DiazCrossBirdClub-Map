import type { Spectrogram } from './audioProcessing';

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'processing' | 'ready';
export type PermissionDialog = 'explanation' | 'blocked' | null;
export type TrimHandleName = 'start' | 'end';
// The three noise-reduction strengths, cycled by one header button: audio
// outside the drawn keep bands is left untouched (0), halved (0.5), or
// silenced (1).
export type DenoiseIntensity = 0 | 0.5 | 1;

// One frequency range the user drew on the spectrogram to keep. Everything
// outside the drawn bands is attenuated at the selected denoise strength.
// Bands never overlap: drawing over an existing band merges it into one
// range, and erasing cuts a drawn range into the pieces that stay.
export type KeepBand = {
    id: string;
    lowHz: number;
    highHz: number;
};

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