import type { Spectrogram } from './audioProcessing';

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'processing' | 'ready';
export type PermissionDialog = 'explanation' | 'blocked' | null;
export type TrimHandleName = 'start' | 'end';
// The three band-mute strengths, cycled by one header button: audio outside
// the drawn keep bands is left untouched (0), halved (0.5), or silenced (1).
// Adding the first keep band switches the strength on at half automatically.
export type DenoiseIntensity = 0 | 0.5 | 1;

// One frequency range the user drew on the spectrogram to keep. Everything
// outside the drawn bands is attenuated at the selected mute strength.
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
    // Keep-band edge/middle labels placed inside the axis column at the drawn
    // bands' frequencies, in the same offset space as the ticks.
    bandLabels: BandScaleLabel[];
};

// A drawn band's frequency range shown on the scale column beside the
// spectrogram: two edge labels (the band's stop and start) aligned with the
// band's edges on the scale, plus the range label across its middle when the
// band is tall enough to hold it.
export type BandScaleLabel = {
    bandId: string;
    // Percentage offsets from the top of the graphic, in the same space as
    // the FrequencyLabel ticks.
    topOffset: number;
    bottomOffset: number;
    midOffset: number;
    stopText: string;
    startText: string;
    rangeText: string;
};