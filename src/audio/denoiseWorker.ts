import { clampChannelsToUnit, computeSpectrogramChannels, denoiseSamples } from './audioProcessing';

type DenoiseWorkerRequest = {
    type: 'denoise';
    requestId: number;
    channels: Float32Array[];
    sampleRate: number;
    intensity: number;
    spectrogramColumns: number;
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

self.onmessage = async (event: MessageEvent<DenoiseWorkerRequest>) => {
    const request = event.data;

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
    const denoised = denoiseSamples(request.channels.map((channel) => channel.slice(0)), request.intensity, (phase, progress) => {
        phases.set(phase, progress);
        postProgress();
    });
    clampChannelsToUnit(denoised);

    (self as unknown as { postMessage: (value: DenoiseWorkerResponse) => void }).postMessage({
        type: 'result',
        requestId: request.requestId,
        channels: denoised,
        spectrogram: computeSpectrogramChannels(denoised[0], request.sampleRate, request.spectrogramColumns)
    });
};