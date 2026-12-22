import DenoiseWorker from './denoiseWorker?worker';
import { clampChannelsToUnit, computeSpectrogramChannels, createPcmBuffer, denoiseSamples, type DenoiseProgress, type Spectrogram } from './audioProcessing';

export type DenoiseJobResult = {
    buffer: AudioBuffer;
    spectrogram: Spectrogram;
};

export type DenoiseJobRequest = {
    channels: Float32Array[];
    sampleRate: number;
    intensity: number;
    spectrogramColumns: number;
};

// A job superseded by a newer request rejects with this instead of computing.
export class DenoiseCancelledError extends Error {
    constructor() {
        super('Denoise job superseded by a newer request.');
        this.name = 'DenoiseCancelledError';
    }
}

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

let worker: Worker | null = null;
let active: ActiveJob | null = null;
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

    if (!active || message.requestId !== active.requestId) {
        return;
    }

    const job = active;

    if (message.type === 'progress') {
        for (const { phase, progress } of message.phases) {
            job.onProgress?.(phase, progress);
        }

        return;
    }

    active = null;
    job.resolve({
        buffer: createPcmBuffer(message.channels.map((channel) => channel.slice(0)), job.sampleRate),
        spectrogram: message.spectrogram
    });
}

function runOnMainThread(request: DenoiseJobRequest, onProgress?: DenoiseProgress): DenoiseJobResult {
    const channels = request.channels.map((channel) => channel.slice(0));
    const denoised = request.intensity > 0 ? denoiseSamples(channels, request.intensity, onProgress) : channels;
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
    if (active) {
        const superseded = active;
        active = null;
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
        active = job;
        workerInstance.onmessage = handleMessage;

        workerInstance.onerror = () => {
            if (active === job) {
                active = null;
                reject(new Error('The denoise worker failed.'));
            }
        };

        // Transfer the input buffers: the caller never reads these arrays again.
        workerInstance.postMessage(
            { ...request, type: 'denoise', requestId: job.requestId },
            request.channels.map((channel) => channel.buffer as ArrayBuffer)
        );
    });
}