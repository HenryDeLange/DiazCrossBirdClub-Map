import DenoiseWorker from './denoiseWorker?worker';
import {
    applyGainToChannels,
    bandRejectFilterChannels,
    clampChannelsToUnit,
    computeSpectrogramChannels,
    createPcmBuffer,
    type DenoiseProgress,
    type FrequencyRange,
    type Spectrogram
} from './audioProcessing';

export type DenoiseJobResult = {
    buffer: AudioBuffer;
    spectrogram: Spectrogram;
};

export type DenoiseJobRequest = {
    channels: Float32Array[];
    sampleRate: number;
    intensity: number;
    blockedBands: FrequencyRange[];
    spectrogramColumns: number;
};

// A job superseded by a newer request rejects with this instead of computing.
export class DenoiseCancelledError extends Error {
    constructor() {
        super('Denoise job superseded by a newer request.');
        this.name = 'DenoiseCancelledError';
    }
}

export type ClipSpectrogramRequest = {
    channel: Float32Array;
    sampleRate: number;
    gain: number;
    columns: number;
};

export type ClipSpectrogramResult = {
    spectrogram: Spectrogram;
};

type WorkerProgressMessage = {
    type: 'progress';
    requestId: number;
    phases: Array<{ phase: 'estimate' | 'filter'; progress: number }>;
};

type WorkerResultMessage = {
    type: 'result';
    requestId: number;
    channels: Float32Array[];
    spectrogram: Spectrogram;
};

type ActiveJob = {
    requestId: number;
    sampleRate: number;
    onProgress?: DenoiseProgress;
    resolve: (result: DenoiseJobResult) => void;
    reject: (reason: unknown) => void;
};

type ActiveClipJob = {
    requestId: number;
    resolve: (result: ClipSpectrogramResult) => void;
    reject: (reason: unknown) => void;
};

let worker: Worker | null = null;
let activeDenoise: ActiveJob | null = null;
let activeClip: ActiveClipJob | null = null;
let activeRequestId = 1;

function getWorker(): Worker | null {
    if (typeof Worker === 'undefined') {
        return null;
    }

    if (!worker) {
        try {
            worker = new DenoiseWorker();
        } catch {
            worker = null;
        }
    }

    return worker;
}

function handleMessage(event: MessageEvent<WorkerProgressMessage | WorkerResultMessage>): void {
    const message = event.data;

    if (message.type === 'progress') {
        if (activeDenoise && message.requestId === activeDenoise.requestId) {
            for (const { phase, progress } of message.phases) {
                activeDenoise.onProgress?.(phase, progress);
            }
        }

        return;
    }

    if (activeClip && message.requestId === activeClip.requestId) {
        const clipJob = activeClip;
        activeClip = null;
        clipJob.resolve({ spectrogram: message.spectrogram });
        return;
    }

    if (!activeDenoise || message.requestId !== activeDenoise.requestId) {
        return;
    }

    const job = activeDenoise;

    activeDenoise = null;
    job.resolve({
        buffer: createPcmBuffer(message.channels.map((channel) => channel.slice(0)), job.sampleRate),
        spectrogram: message.spectrogram
    });
}

function runOnMainThread(request: DenoiseJobRequest, onProgress?: DenoiseProgress): DenoiseJobResult {
    const channels = request.channels.map((channel) => channel.slice(0));
    // `slice` widens the generic buffer type in recent TS; the arrays here are
    // always plain-heap, so narrow it back for the denoise helpers.
    let denoised: Float32Array[] = channels;

    if (request.intensity > 0) {
        denoised = bandRejectFilterChannels(channels, request.sampleRate, request.blockedBands, request.intensity, onProgress);
    }

    clampChannelsToUnit(denoised); // overlap-add synthesis can overshoot slightly

    return {
        buffer: createPcmBuffer(denoised, request.sampleRate),
        spectrogram: computeSpectrogramChannels(denoised[0], request.sampleRate, request.spectrogramColumns)
    };
}

// Any running job is superseded by the new request, so only the latest
// settings are ever fully computed. Rejections with DenoiseCancelledError
// from the caller's point of view mean "another request took over".
export function runDenoiseJob(request: DenoiseJobRequest, onProgress?: DenoiseProgress): Promise<DenoiseJobResult> {
    if (activeDenoise) {
        const superseded = activeDenoise;
        activeDenoise = null;
        superseded.reject(new DenoiseCancelledError());
    }

    const workerInstance = getWorker();

    if (!workerInstance) {
        return Promise.resolve(runOnMainThread(request, onProgress));
    }

    const job: ActiveJob = {
        requestId: activeRequestId++,
        sampleRate: request.sampleRate,
        onProgress,
        resolve: () => { },
        reject: () => { }
    };

    return new Promise<DenoiseJobResult>((resolve, reject) => {
        job.resolve = resolve;
        job.reject = reject;
        activeDenoise = job;
        workerInstance.onmessage = handleMessage;

        workerInstance.onerror = () => {
            if (activeDenoise === job) {
                activeDenoise = null;
                reject(new Error('The denoise worker failed.'));
            }

            if (activeClip) {
                const failedClip = activeClip;
                activeClip = null;
                failedClip.reject(new Error('The denoise worker failed.'));
            }
        };

        // Transfer the input buffers: the caller never reads these arrays again.
        workerInstance.postMessage(
            { ...request, type: 'denoise', requestId: job.requestId },
            request.channels.map((channel) => channel.buffer as ArrayBuffer)
        );
    });
}

// Clip-view resampling runs in the same worker as denoising, so the FFT never
// blocks the UI. A newer clip request supersedes the previous one, and the
// transferred channel array is never read again on the main thread.
export function runClipSpectrogramJob(request: ClipSpectrogramRequest): Promise<ClipSpectrogramResult> {
    if (activeClip) {
        const superseded = activeClip;
        activeClip = null;
        superseded.reject(new DenoiseCancelledError());
    }

    const workerInstance = getWorker();

    if (!workerInstance) {
        const channel = request.channel.slice(0);

        if (request.gain !== 1) {
            applyGainToChannels([channel], request.gain);
        }

        return Promise.resolve({ spectrogram: computeSpectrogramChannels(channel, request.sampleRate, request.columns) });
    }

    const job: ActiveClipJob = {
        requestId: activeRequestId++,
        resolve: () => { },
        reject: () => { }
    };

    return new Promise<ClipSpectrogramResult>((resolve, reject) => {
        job.resolve = resolve;
        job.reject = reject;
        activeClip = job;
        workerInstance.onmessage = handleMessage;

        workerInstance.onerror = () => {
            if (activeClip === job) {
                activeClip = null;
                reject(new Error('The denoise worker failed.'));
            }
        };

        workerInstance.postMessage(
            {
                type: 'clip',
                requestId: job.requestId,
                channel: request.channel,
                sampleRate: request.sampleRate,
                gain: request.gain,
                columns: request.columns
            },
            [request.channel.buffer as ArrayBuffer]
        );
    });
}