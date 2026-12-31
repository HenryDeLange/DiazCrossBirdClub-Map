export function pickRecorderMimeType(): string {
    const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4'
    ];

    for (const candidate of candidates) {
        if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)) {
            return candidate;
        }
    }

    return '';
}

let decodeContext: AudioContext | null = null;

function getDecodeContext(): AudioContext {
    if (!decodeContext || decodeContext.state === 'closed') {
        decodeContext = new AudioContext();
    }

    return decodeContext;
}

export async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer> {
    const arrayBuffer = await blob.arrayBuffer();
    return getDecodeContext().decodeAudioData(arrayBuffer);
}

export function closeDecodeContext(): void {
    if (decodeContext && decodeContext.state !== 'closed') {
        void decodeContext.close().catch(() => { });
    }

    decodeContext = null;
}

// Plain sample arrays keep the clip pipeline shareable between the main
// thread and the denoise worker (AudioBuffer channel data cannot cross it).
export function sliceChannels(source: AudioBuffer, startSeconds: number, endSeconds: number): Float32Array[] {
    const sampleRate = source.sampleRate;
    const startSample = Math.max(0, Math.min(source.length - 1, Math.round(startSeconds * sampleRate)));
    const endSample = Math.max(startSample + 1, Math.min(source.length, Math.round(endSeconds * sampleRate)));
    const channels: Float32Array[] = [];

    for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
        const sourceData = source.getChannelData(channel);
        const sliced = new Float32Array(endSample - startSample);
        sliced.set(sourceData.subarray(startSample, endSample));
        channels.push(sliced);
    }

    return channels;
}

export function applyGainToChannels(channels: Float32Array[], gain: number): void {
    for (const data of channels) {
        for (let index = 0; index < data.length; index += 1) {
            // Soft-knee saturation instead of hard clipping: at high boost levels
            // tanh keeps peaks musical rather than producing harsh digital distortion.
            data[index] = Math.tanh(data[index] * gain);
        }
    }
}

export function clampChannelsToUnit(channels: Float32Array[]): void {
    for (const data of channels) {
        for (let index = 0; index < data.length; index += 1) {
            data[index] = Math.max(-1, Math.min(1, data[index]));
        }
    }
}

export function createPcmBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
    const length = channels.length > 0 ? Math.max(1, channels[0].length) : 1;
    const buffer = getDecodeContext().createBuffer(Math.max(1, channels.length), length, sampleRate);

    for (let index = 0; index < channels.length; index += 1) {
        buffer.getChannelData(index).set(channels[index]);
    }

    return buffer;
}

export function encodeWavBuffer(buffer: AudioBuffer): Blob {
    const channelCount = buffer.numberOfChannels;
    const frameCount = buffer.length;
    const bytesPerSample = 2;
    const blockAlign = channelCount * bytesPerSample;
    const dataSize = frameCount * blockAlign;
    const sampleRate = buffer.sampleRate;
    const wav = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wav);
    const writeText = (offset: number, text: string) => {
        for (let index = 0; index < text.length; index += 1) {
            view.setUint8(offset + index, text.charCodeAt(index));
        }
    };

    writeText(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channelCount, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, dataSize, true);

    const channels: Float32Array[] = [];
    for (let channel = 0; channel < channelCount; channel += 1) {
        channels.push(buffer.getChannelData(channel));
    }

    let offset = 44;
    for (let frame = 0; frame < frameCount; frame += 1) {
        for (let channel = 0; channel < channelCount; channel += 1) {
            const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
            view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
            offset += bytesPerSample;
        }
    }

    return new Blob([wav], { type: 'audio/wav' });
}

export function applyGainInPlace(buffer: AudioBuffer, gain: number): void {
    applyGainToChannels(Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)), gain);
}

// Frequency-band muting for the bird calls this app records. The user draws
// bands to keep and everything outside them is attenuated (half or fully) by
// denoiseWorker/bandRejectFilterChannels below, so the call itself stands out
// when it is played back or downloaded. It runs on plain sample arrays so it
// can also run inside the denoise worker.
const DENOISE_FFT_SIZE = 2048;

const denoiseHann = (() => {
    const window = new Float32Array(DENOISE_FFT_SIZE);

    for (let index = 0; index < DENOISE_FFT_SIZE; index += 1) {
        window[index] = 0.5 * (1 - Math.cos((2 * Math.PI * index) / DENOISE_FFT_SIZE));
    }

    return window;
})();

export type DenoiseProgress = (progress: number) => void;

// Lets the event loop run between chunks of main-thread fallback work so a
// long FFT cannot freeze the UI. Workers never need it (they are already
// off-thread) but it is harmless there.
export function yieldToEventLoop(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

// Per-bin gain for the blocked ranges: zero inside a blocked range and a
// raised-cosine ramp back to 1 outside it, so the stop-band edges do not
// ring. Ranges are merged first, and each bin takes the *minimum* of the
// fades of the ranges touching it — multiplying the fades instead would
// stack the two neighbouring fades across a narrow keep band (a 200 Hz keep
// band between two blocks lost ~75% of its centre), which is what made Full
// sound distorted while Partial, mixed with the untouched raw signal,
// masked it. An edge's ramp is also capped by the keep gap facing it, so
// the ramps from opposite sides of a narrow keep band finish before they
// meet and the band's interior stays at full gain.
function buildBandRejectGain(sampleRate: number, size: number, blocked: FrequencyRange[]): Float32Array {
    const bins = size / 2 + 1;
    const binHz = sampleRate / size;
    const nyquistBin = bins - 1;
    const gain = new Float32Array(bins);

    gain.fill(1);

    const ranges: Array<{ loBin: number; hiBin: number }> = [];

    for (const range of blocked) {
        const lowHz = Math.max(0, Math.min(range.lowHz, range.highHz));
        const highHz = Math.min((size * binHz) / 2, Math.max(range.lowHz, range.highHz));

        if (highHz <= lowHz) {
            continue;
        }

        ranges.push({
            loBin: Math.max(0, Math.floor(lowHz / binHz)),
            hiBin: Math.min(nyquistBin, Math.ceil(highHz / binHz))
        });
    }

    ranges.sort((first, second) => first.loBin - second.loBin);

    for (let index = ranges.length - 1; index > 0; index -= 1) {
        if (ranges[index].loBin <= ranges[index - 1].hiBin + 1) {
            ranges[index - 1].hiBin = Math.max(ranges[index - 1].hiBin, ranges[index].hiBin);
            ranges.splice(index, 1);
        }
    }

    ranges.forEach(({ loBin, hiBin }, index) => {
        for (let bin = loBin; bin <= hiBin; bin += 1) {
            gain[bin] = 0;
        }

        // Fixed-width edges: a transition proportional to the blocked range
        // would fade far into the neighbouring keep band (a 6-24 kHz block
        // fades ~1.8 kHz into a 2-6 kHz keep band). Cap the ramp by half the
        // range width and by half the keep gap facing the edge.
        const byWidth = Math.max(1, Math.floor((hiBin - loBin + 1) / 2));
        const previous = ranges[index - 1];
        const next = ranges[index + 1];
        const lowTransition = Math.min(8, byWidth, previous ? Math.floor((loBin - previous.hiBin - 1) / 2) : 8);
        const highTransition = Math.min(8, byWidth, next ? Math.floor((next.loBin - hiBin - 1) / 2) : 8);

        for (let bin = Math.max(0, loBin - lowTransition); bin < loBin; bin += 1) {
            const x = (bin - (loBin - lowTransition)) / lowTransition;
            gain[bin] = Math.min(gain[bin], 0.5 * (1 + Math.cos(Math.PI * x)));
        }

        for (let bin = hiBin + 1; bin <= Math.min(nyquistBin, hiBin + highTransition); bin += 1) {
            const x = (bin - hiBin) / highTransition;
            gain[bin] = Math.min(gain[bin], 0.5 * (1 - Math.cos(Math.PI * x)));
        }
    });

    return gain;
}

// Frequency-band muting: the user picks bands to keep and everything outside
// them is attenuated, so the mute leaves whatever the user kept exactly as
// recorded (a static band-reject never guesses at call content the way an
// adaptive noise estimate can).
//
// Implemented as STFT band-reject: sqrt-Hann analysis and synthesis windows at
// 75% overlap (their product is Hann, which overlap-adds to a constant 2.0,
// matching the inverse transform's size scaling), a per-bin gain curve of
// zeros inside the blocked ranges, and overlap-add resynthesis. A full window
// of zero padding on each side keeps the clip edges from fading. `mix`
// crossfades the result with the raw input so the mute strengths (partial or
// full) carry meaning.
type BandRejectState = {
    amount: number;
    size: number;
    hop: number;
    gain: Float32Array;
    analysisWindow: Float32Array;
    synthesisScale: number;
    sampleLength: number;
    pad: number;
    paddedLength: number;
    frameCount: number;
    real: Float32Array;
    imag: Float32Array;
    halfSize: number;
};

function buildBandRejectState(channels: Float32Array[], sampleRate: number, blocked: FrequencyRange[], mix: number): BandRejectState | null {
    const amount = Math.max(0, Math.min(1, mix));

    if (amount <= 0 || blocked.length === 0 || channels.length === 0) {
        return null;
    }

    const size = DENOISE_FFT_SIZE;
    const analysisWindow = new Float32Array(size);

    for (let index = 0; index < size; index += 1) {
        analysisWindow[index] = Math.sqrt(denoiseHann[index]);
    }

    const sampleLength = channels[0].length;
    const pad = size;

    return {
        amount,
        size,
        hop: size / 4,
        gain: buildBandRejectGain(sampleRate, size, blocked),
        analysisWindow,
        synthesisScale: 1 / (size * 2),
        sampleLength,
        pad,
        paddedLength: sampleLength + 2 * pad,
        frameCount: Math.floor((sampleLength + 2 * pad - size) / (size / 4)) + 1,
        real: new Float32Array(size),
        imag: new Float32Array(size),
        halfSize: size / 2
    };
}

function processBandRejectFrame(state: BandRejectState, padded: Float32Array, filtered: Float32Array, frame: number): void {
    const { size, hop, gain, analysisWindow, synthesisScale, real, imag, halfSize } = state;
    const start = frame * hop;

    real.fill(0);
    imag.fill(0);

    for (let index = 0; index < size; index += 1) {
        real[index] = padded[start + index] * analysisWindow[index];
    }

    fftInPlace(real, imag);

    for (let bin = 0; bin < size; bin += 1) {
        const magnitudeBin = bin <= halfSize ? bin : size - bin;
        const binGain = gain[magnitudeBin];
        real[bin] *= binGain;
        imag[bin] *= binGain;
    }

    // Inverse transform: conjugate, run the forward FFT, conjugate
    // back, and divide by size. A second forward FFT on its own
    // time-reverses the frame instead of inverting it.
    for (let index = 0; index < size; index += 1) {
        imag[index] = -imag[index];
    }

    fftInPlace(real, imag);

    for (let index = 0; index < size; index += 1) {
        imag[index] = -imag[index];
        filtered[start + index] += real[index] * analysisWindow[index] * synthesisScale;
    }
}

function mixBandRejectChannel(state: BandRejectState, input: Float32Array, filtered: Float32Array): Float32Array {
    const output = new Float32Array(state.sampleLength);

    for (let index = 0; index < state.sampleLength; index += 1) {
        output[index] = (1 - state.amount) * input[index] + state.amount * filtered[state.pad + index];
    }

    return output;
}

export function bandRejectFilterChannels(
    channels: Float32Array[],
    sampleRate: number,
    blocked: FrequencyRange[],
    mix: number,
    onProgress?: DenoiseProgress
): Float32Array<ArrayBufferLike>[] {
    const state = buildBandRejectState(channels, sampleRate, blocked, mix);

    if (!state) {
        return channels;
    }

    const results: Float32Array[] = [];

    for (const input of channels) {
        const padded = new Float32Array(state.paddedLength);
        padded.set(input, state.pad);
        const filtered = new Float32Array(state.paddedLength);

        for (let frame = 0; frame < state.frameCount; frame += 1) {
            processBandRejectFrame(state, padded, filtered, frame);
        }

        results.push(mixBandRejectChannel(state, input, filtered));

        if (onProgress) {
            onProgress(results.length / channels.length);
        }
    }

    return results;
}

// Chunked variant for the main-thread fallback: yields to the event loop
// every 16 frames per channel so the UI stays responsive.
export async function bandRejectFilterChannelsAsync(
    channels: Float32Array[],
    sampleRate: number,
    blocked: FrequencyRange[],
    mix: number,
    onProgress?: DenoiseProgress
): Promise<Float32Array[]> {
    const state = buildBandRejectState(channels, sampleRate, blocked, mix);

    if (!state) {
        return channels;
    }

    const results: Float32Array[] = [];

    for (const input of channels) {
        const padded = new Float32Array(state.paddedLength);
        padded.set(input, state.pad);
        const filtered = new Float32Array(state.paddedLength);

        for (let frame = 0; frame < state.frameCount; frame += 1) {
            if (frame > 0 && frame % 16 === 0) {
                await yieldToEventLoop();
            }

            processBandRejectFrame(state, padded, filtered, frame);
        }

        results.push(mixBandRejectChannel(state, input, filtered));

        if (onProgress) {
            onProgress(results.length / channels.length);
        }

        await yieldToEventLoop();
    }

    return results;
}

export type Spectrogram = { columns: number; rows: number; max: number; data: Float32Array };

// Frequencies a rendered spectrogram covers, in hertz. `minHz` is the lowest
// analysed bin and `maxHz` sits just below Nyquist.
export type SpectrogramFrequencyBounds = { minHz: number; maxHz: number };

// A frequency range in hertz, used to mark bands the narrow denoise mode
// should block from the audio.
export type FrequencyRange = { lowHz: number; highHz: number };

const FFT_SIZE = 2048;
// Rows are spaced logarithmically across the analysed range. More rows cost
// memory (columns * rows * 4 bytes per spectrogram) but keep a zoomed band
// sharp: at 224 rows a bird-focused band is drawn from roughly 110 of them
// rather than stretching about 80.
const SPECTROGRAM_ROWS = 224;
const MIN_FREQUENCY = 40;

// Column count used for every UI spectrogram (full recording and clip preview).
export const SPECTROGRAM_COLUMNS = 960;

// Width of a single analysis bin, shared with the frequency-scale labels so
// they always match the rendered spectrogram.
export function spectrogramBinHz(sampleRate: number): number {
    return sampleRate / FFT_SIZE;
}

// Lowest analysis bin used by the logarithmic row layout; shared with the
// frequency-scale labels so they always match the rendered spectrogram.
export function spectrogramMinBin(sampleRate: number): number {
    const maxBin = FFT_SIZE / 2 - 1;
    return Math.max(1, Math.min(maxBin, Math.round((MIN_FREQUENCY * FFT_SIZE) / sampleRate)));
}

// Fractional position of a frequency in the analysed range, from the top edge
// (0 = highest) to the bottom (1 = lowest), mirroring the logarithmic row
// mapping. Values outside the range are clamped rather than rejected, because
// the frequency band can be panned and zoomed past the analysed edges.
export function spectrogramFrequencyTopFraction(frequencyHz: number, sampleRate: number): number {
    const minBin = spectrogramMinBin(sampleRate);
    const maxBin = FFT_SIZE / 2 - 1;
    const bin = Math.max(minBin, Math.min(maxBin, (frequencyHz * FFT_SIZE) / sampleRate));
    const exponent = Math.log(bin / minBin) / Math.log(maxBin / minBin);

    return 1 - exponent;
}

// Inverse of spectrogramFrequencyTopFraction: frequency under a fractional
// top-edge position (0 = highest analysed, 1 = lowest). Positions past the edges
// clamp to the range's boundary frequencies, mirroring the forward mapping.
export function spectrogramFrequencyAtTopFraction(topFraction: number, sampleRate: number): number {
    const minBin = spectrogramMinBin(sampleRate);
    const maxBin = FFT_SIZE / 2 - 1;
    const clamped = Math.max(0, Math.min(1, topFraction));
    const bin = minBin * Math.pow(maxBin / minBin, 1 - clamped);

    return (bin * sampleRate) / FFT_SIZE;
}

// Frequency bounds the rendered spectrogram covers, derived from the analysis
// settings so the labels and the zoom limits can never disagree.
export function spectrogramFrequencyBounds(sampleRate: number): SpectrogramFrequencyBounds {
    const binHz = spectrogramBinHz(sampleRate);

    return {
        minHz: spectrogramMinBin(sampleRate) * binHz,
        maxHz: (FFT_SIZE / 2 - 1) * binHz
    };
}

const hannWindow = (() => {
    const window = new Float32Array(FFT_SIZE);

    for (let index = 0; index < FFT_SIZE; index += 1) {
        window[index] = 0.5 * (1 - Math.cos((2 * Math.PI * index) / (FFT_SIZE - 1)));
    }

    return window;
})();

// Iterative radix-2 Cooley-Tukey FFT over interleaved real/imag buffers.
function fftInPlace(real: Float32Array, imag: Float32Array): void {
    const size = real.length;

    for (let i = 1, j = 0; i < size; i += 1) {
        let bit = size >> 1;
        for (; j & bit; bit >>= 1) {
            j ^= bit;
        }

        j ^= bit;

        if (i < j) {
            const realSwap = real[i];
            real[i] = real[j];
            real[j] = realSwap;
            const imagSwap = imag[i];
            imag[i] = imag[j];
            imag[j] = imagSwap;
        }
    }

    for (let span = 2; span <= size; span <<= 1) {
        const angle = (-2 * Math.PI) / span;
        const halfSpan = span / 2;

        for (let start = 0; start < size; start += span) {
            for (let offset = 0; offset < halfSpan; offset += 1) {
                const twiddleReal = Math.cos(angle * offset);
                const twiddleImag = Math.sin(angle * offset);
                const even = start + offset;
                const odd = even + halfSpan;
                const oddReal = real[odd] * twiddleReal - imag[odd] * twiddleImag;
                const oddImag = real[odd] * twiddleImag + imag[odd] * twiddleReal;

                real[odd] = real[even] - oddReal;
                imag[odd] = imag[even] - oddImag;
                real[even] += oddReal;
                imag[even] += oddImag;
            }
        }
    }
}

type SpectrogramState = {
    columns: number;
    rows: number;
    rowBins: Int32Array;
    data: Float32Array;
    real: Float32Array;
    imag: Float32Array;
    max: number;
};

function buildSpectrogramState(columnCount: number, sampleRate: number): SpectrogramState {
    const columns = Math.max(1, Math.floor(columnCount));
    const rows = SPECTROGRAM_ROWS;
    const maxBin = FFT_SIZE / 2 - 1;
    const minBin = spectrogramMinBin(sampleRate);
    // Row 0 is the top of the display, so it maps to the highest frequency.
    // The rows cover the whole analysed range; the frequency scale warp is a
    // resample of these rows at draw time (see spectrogramSourceFractionAtDisplay),
    // which keeps the colormapped bitmap cache valid at any warp.
    const binRatio = maxBin / minBin;
    const rowBins = new Int32Array(rows);

    for (let row = 0; row < rows; row += 1) {
        rowBins[row] = Math.max(0, Math.min(maxBin, Math.round(minBin * Math.pow(binRatio, (rows - 1 - row) / (rows - 1)))));
    }

    return {
        columns,
        rows,
        rowBins,
        data: new Float32Array(columns * rows),
        real: new Float32Array(FFT_SIZE),
        imag: new Float32Array(FFT_SIZE),
        max: 0
    };
}

function processSpectrogramColumns(state: SpectrogramState, channel: Float32Array, startColumn: number, endColumn: number): void {
    for (let column = startColumn; column < endColumn; column += 1) {
        const center = Math.floor(((column + 0.5) / state.columns) * channel.length);
        const windowStart = center - Math.floor(FFT_SIZE / 2);

        for (let index = 0; index < FFT_SIZE; index += 1) {
            const sampleIndex = windowStart + index;
            const sample = sampleIndex >= 0 && sampleIndex < channel.length ? channel[sampleIndex] : 0;
            state.real[index] = sample * hannWindow[index];
            state.imag[index] = 0;
        }

        fftInPlace(state.real, state.imag);

        for (let row = 0; row < state.rows; row += 1) {
            const bin = state.rowBins[row];
            const magnitude = Math.hypot(state.real[bin], state.imag[bin]);

            if (magnitude > state.max) {
                state.max = magnitude;
            }

            state.data[row * state.columns + column] = magnitude;
        }
    }
}

export function computeSpectrogramChannels(channel: Float32Array, sampleRate: number, columnCount: number): Spectrogram {
    const state = buildSpectrogramState(columnCount, sampleRate);
    processSpectrogramColumns(state, channel, 0, state.columns);

    return { columns: state.columns, rows: state.rows, max: state.max, data: state.data };
}

// Chunked variant for the main-thread fallback: yields to the event loop
// every 32 columns so the UI stays responsive.
export async function computeSpectrogramChannelsAsync(channel: Float32Array, sampleRate: number, columnCount: number): Promise<Spectrogram> {
    const state = buildSpectrogramState(columnCount, sampleRate);

    for (let start = 0; start < state.columns; start += 32) {
        processSpectrogramColumns(state, channel, start, Math.min(state.columns, start + 32));
        await yieldToEventLoop();
    }

    return { columns: state.columns, rows: state.rows, max: state.max, data: state.data };
}
