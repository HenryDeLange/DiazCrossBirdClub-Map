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

// Light broadband noise reduction (wind hiss, traffic rumble) via STFT
// spectral gating: a Wiener-style gain derived from a per-bin noise floor,
// smoothed over neighbours and time so it does not sound chopped up.
// Runs on plain sample arrays so it can also run inside the denoise worker.
const DENOISE_FFT_SIZE = 1024;

const denoiseHann = (() => {
    const window = new Float32Array(DENOISE_FFT_SIZE);

    for (let index = 0; index < DENOISE_FFT_SIZE; index += 1) {
        window[index] = 0.5 * (1 - Math.cos((2 * Math.PI * index) / DENOISE_FFT_SIZE));
    }

    return window;
})();

export type DenoiseProgress = (phase: 'estimate' | 'filter', progress: number) => void;

export function denoiseSamples(channels: Float32Array[], intensity: number, onProgress?: DenoiseProgress): Float32Array[] {
    const strength = Math.max(0, Math.min(1, intensity));
    if (strength <= 0 || channels.length === 0 || channels[0].length < DENOISE_FFT_SIZE) {
        return channels;
    }

    const sampleLength = channels[0].length;
    const size = DENOISE_FFT_SIZE;
    const hop = size / 4;
    const bins = size / 2 + 1;
    const frameCount = Math.ceil(sampleLength / hop);
    // Hann analysis + Hann synthesis at 75% overlap sums to a constant 1.5.
    const synthesisScale = 1 / (size * 1.5);
    const real = new Float32Array(size);
    const imag = new Float32Array(size);
    const power = new Float32Array(bins);
    const gain = new Float32Array(bins);
    const noiseFloor = new Float32Array(bins);
    const results: Float32Array[] = [];

    for (let channel = 0; channel < channels.length; channel += 1) {
        const input = channels[channel];
        const output = new Float32Array(sampleLength);

        // Pass 1: per-bin minimum power across the clip estimates the noise floor.
        noiseFloor.fill(Number.POSITIVE_INFINITY);

        for (let frame = 0; frame < frameCount; frame += 1) {
            const start = frame * hop;

            for (let index = 0; index < size; index += 1) {
                const sampleIndex = start + index;
                real[index] = sampleIndex < sampleLength ? input[sampleIndex] * denoiseHann[index] : 0;
                imag[index] = 0;
            }

            fftInPlace(real, imag);

            for (let bin = 0; bin < bins; bin += 1) {
                const value = real[bin] * real[bin] + imag[bin] * imag[bin];
                if (value < noiseFloor[bin]) {
                    noiseFloor[bin] = value;
                }
            }

            if (onProgress && frame % 8 === 7) {
                onProgress('estimate', frame / frameCount);
            }
        }

        for (let bin = 0; bin < bins; bin += 1) {
            if (!Number.isFinite(noiseFloor[bin]) || noiseFloor[bin] <= 0) {
                noiseFloor[bin] = 1e-12;
            }
        }

        // Pass 2: Wiener gain per frame with light temporal smoothing.
        gain.fill(1);

        for (let frame = 0; frame < frameCount; frame += 1) {
            const start = frame * hop;

            for (let index = 0; index < size; index += 1) {
                const sampleIndex = start + index;
                real[index] = sampleIndex < sampleLength ? input[sampleIndex] * denoiseHann[index] : 0;
                imag[index] = 0;
            }

            fftInPlace(real, imag);

            for (let bin = 0; bin < bins; bin += 1) {
                power[bin] = real[bin] * real[bin] + imag[bin] * imag[bin];
            }

            for (let bin = 0; bin < bins; bin += 1) {
                // Average power and noise over neighbouring bins to keep the gain smooth.
                const previous = Math.max(0, bin - 1);
                const next = Math.min(bins - 1, bin + 1);
                const smoothedPower = (power[previous] + power[bin] + power[next]) / 3;
                const smoothedNoise = (noiseFloor[previous] + noiseFloor[bin] + noiseFloor[next]) / 3;
                let binGain = smoothedPower / (smoothedPower + 2.5 * smoothedNoise);
                binGain = Math.max(binGain, 0.05);
                // Blend with the previous frame, then with the dry signal.
                binGain = 0.6 * binGain + 0.4 * gain[bin];
                gain[bin] = 1 - strength * (1 - binGain);
            }

            // Rebuild the hermitian spectrum and overlap-add the filtered frame.
            for (let bin = 1; bin < size / 2; bin += 1) {
                imag[bin] = -imag[bin];
                imag[size - bin] = -imag[size - bin];
            }

            fftInPlace(real, imag);

            for (let index = 0; index < size; index += 1) {
                const sampleIndex = start + index;
                if (sampleIndex < sampleLength) {
                    output[sampleIndex] += real[index] * denoiseHann[index] * synthesisScale;
                }
            }

            if (onProgress && frame % 8 === 7) {
                onProgress('filter', frame / frameCount);
            }
        }

        results.push(output);
    }

    return results;
}

export type Spectrogram = { columns: number; rows: number; max: number; data: Float32Array };

const FFT_SIZE = 2048;
const SPECTROGRAM_ROWS = 160;
const MIN_FREQUENCY = 40;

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

export function computeSpectrogram(buffer: AudioBuffer, columnCount: number): Spectrogram {
    return computeSpectrogramChannels(buffer.getChannelData(0), buffer.sampleRate, columnCount);
}

export function computeSpectrogramChannels(channel: Float32Array, sampleRate: number, columnCount: number): Spectrogram {
    const columns = Math.max(1, Math.floor(columnCount));
    const rows = SPECTROGRAM_ROWS;
    const maxBin = FFT_SIZE / 2 - 1;
    const minBin = Math.max(1, Math.min(maxBin, Math.round((MIN_FREQUENCY * FFT_SIZE) / sampleRate)));
    // Row 0 is the top of the display, so it maps to the highest frequency.
    const binRatio = maxBin / minBin;
    const rowBins = new Int32Array(rows);

    for (let row = 0; row < rows; row += 1) {
        rowBins[row] = Math.max(0, Math.min(maxBin, Math.round(minBin * Math.pow(binRatio, (rows - 1 - row) / (rows - 1)))));
    }

    const data = new Float32Array(columns * rows);
    const real = new Float32Array(FFT_SIZE);
    const imag = new Float32Array(FFT_SIZE);
    let max = 0;

    for (let column = 0; column < columns; column += 1) {
        const center = Math.floor(((column + 0.5) / columns) * channel.length);
        const windowStart = center - Math.floor(FFT_SIZE / 2);

        for (let index = 0; index < FFT_SIZE; index += 1) {
            const sampleIndex = windowStart + index;
            const sample = sampleIndex >= 0 && sampleIndex < channel.length ? channel[sampleIndex] : 0;
            real[index] = sample * hannWindow[index];
            imag[index] = 0;
        }

        fftInPlace(real, imag);

        for (let row = 0; row < rows; row += 1) {
            const bin = rowBins[row];
            const magnitude = Math.hypot(real[bin], imag[bin]);

            if (magnitude > max) {
                max = magnitude;
            }

            data[row * columns + column] = magnitude;
        }
    }

    return { columns, rows, max, data };
}