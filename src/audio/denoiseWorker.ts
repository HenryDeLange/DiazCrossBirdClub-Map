import { applyGainToChannels, bandRejectFilterChannels, clampChannelsToUnit, computeSpectrogramChannels, type FrequencyRange } from './audioProcessing';

type DenoiseWorkerRequest = {
    type: 'denoise';
    requestId: number;
    channels: Float32Array[];
    sampleRate: number;
    intensity: number;
    blockedBands: FrequencyRange[];
    spectrogramColumns: number;
};

// Clip-view jobs only resample the selected region (with the output gain
// applied) into a spectrogram, off the main thread.
type ClipWorkerRequest = {
    type: 'clip';
    requestId: number;
    channel: Float32Array;
    sampleRate: number;
    gain: number;
    columns: number;
};

type DenoiseProgressMessage = {
    type: 'progress';
    requestId: number;
    phases: Array<{ phase: 'estimate' | 'filter'; progress: number }>;
};

type DenoiseWorkerResponse = {
    type: 'result';
    requestId: number;
    channels: Float32Array[];
    spectrogram: { columns: number; rows: number; max: number; data: Float32Array };
};

self.onmessage = async (event: MessageEvent<DenoiseWorkerRequest | ClipWorkerRequest>) => {
    const request = event.data;

    if (request.type === 'clip') {
        const channels = [request.channel];

        if (request.gain !== 1) {
            applyGainToChannels(channels, request.gain);
        }

        (self as unknown as { postMessage: (value: DenoiseWorkerResponse) => void }).postMessage({
            type: 'result',
            requestId: request.requestId,
            channels,
            spectrogram: computeSpectrogramChannels(channels[0], request.sampleRate, request.columns)
        });
        return;
    }

    if (request.type !== 'denoise') {
        return;
    }

    const phases = new Map<'estimate' | 'filter', number>();
    let lastSent = 0;
    const postProgress = () => {
        const now = performance.now();

        if (now - lastSent < 100) {
            return;
        }

        lastSent = now;
        (self as unknown as { postMessage: (value: DenoiseProgressMessage) => void }).postMessage({
            type: 'progress',
            requestId: request.requestId,
            phases: Array.from(phases, ([phase, progress]) => ({ phase, progress }))
        });
    };
    const inputs = request.channels.map((channel) => channel.slice(0));
    const onProgress = (phase: 'estimate' | 'filter', progress: number) => {
        phases.set(phase, progress);
        postProgress();
    };
    const denoised = bandRejectFilterChannels(inputs, request.sampleRate, request.blockedBands, request.intensity, onProgress);
    clampChannelsToUnit(denoised);

    (self as unknown as { postMessage: (value: DenoiseWorkerResponse) => void }).postMessage({
        type: 'result',
        requestId: request.requestId,
        channels: denoised,
        spectrogram: computeSpectrogramChannels(denoised[0], request.sampleRate, request.spectrogramColumns)
    });
};