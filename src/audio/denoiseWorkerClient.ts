import DenoiseWorker from './denoiseWorker?worker';
import {
    applyGainToChannels,
    bandRejectFilterChannelsAsync,
    clampChannelsToUnit,
    computeSpectrogramChannelsAsync,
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
    progress: number;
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

function rejectActiveJobs(error: Error): void {
    if (activeDenoise) {
        const job = activeDenoise;
        activeDenoise = null;
        job.reject(error);
    }

    if (activeClip) {
        const job = activeClip;
        activeClip = null;
        job.reject(error);
    }
}

// Destroy the current worker so a superseded computation actually stops
// (a queued `cancel` message could never run while the worker is blocked in
// a synchronous FFT loop) and so a failed worker is never reused. The next
// getWorker() call recreates a fresh instance. Any other job that was
// running or queued in the same worker is rejected as cancelled, since its
// result can no longer arrive.
function terminateWorker(): void {
    if (!worker) {
        return;
    }

    const instance = worker;
    worker = null;
    instance.terminate();
    rejectActiveJobs(new DenoiseCancelledError());
}

function handleError(): void {
    // One persistent handler for the worker's lifetime: worker errors are
    // worker-global, not per-job, so both active jobs must settle. The
    // failed instance is discarded and recreated on demand.
    const instance = worker;
    worker = null;
    if (instance) {
        instance.terminate();
    }
    const error = new Error('The denoise worker failed.');
    if (activeDenoise) {
        const job = activeDenoise;
        activeDenoise = null;
        job.reject(error);
    }
    if (activeClip) {
        const job = activeClip;
        activeClip = null;
        job.reject(error);
    }
}

function handleMessage(event: MessageEvent<WorkerProgressMessage | WorkerResultMessage>): void {
    const message = event.data;

    if (message.type === 'progress') {
        if (activeDenoise && message.requestId === activeDenoise.requestId) {
            activeDenoise.onProgress?.(message.progress);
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

const workersWithHandlers = new WeakSet<Worker>();

function ensureWorkerHandlers(instance: Worker): void {
    // Install once per worker instance, never per job: reassigning
    // onerror/onmessage on each post caused the previous job's handler to
    // be lost, leaving its promise unsettled on a later error.
    if (workersWithHandlers.has(instance)) {
        return;
    }
    workersWithHandlers.add(instance);
    instance.addEventListener('message', handleMessage);
    instance.addEventListener('error', handleError);
}

function getWorker(): Worker | null {
    if (typeof Worker === 'undefined') {
        return null;
    }

    if (!worker) {
        try {
            worker = new DenoiseWorker();
        } catch {
            worker = null;
            return null;
        }
        ensureWorkerHandlers(worker);
    }

    return worker;
}

// Supersede any active job of the same kind before starting a new one.
// Terminating the worker stops the old computation instead of letting it
// run to completion; the requestId checks in handleMessage additionally
// ignore any result posted before termination took effect.
function supersedeActiveJob(kind: 'denoise' | 'clip'): void {
    const active = kind === 'denoise' ? activeDenoise : activeClip;
    if (!active) {
        return;
    }

    if (kind === 'denoise') {
        activeDenoise = null;
    } else {
        activeClip = null;
    }
    active.reject(new DenoiseCancelledError());

    if (worker) {
        terminateWorker();
    }
}

async function runOnMainThread(request: DenoiseJobRequest, onProgress?: DenoiseProgress): Promise<DenoiseJobResult> {
    const channels = request.channels.map((channel) => channel.slice(0));
    let denoised: Float32Array[] = channels;

    if (request.intensity > 0) {
        denoised = await bandRejectFilterChannelsAsync(channels, request.sampleRate, request.blockedBands, request.intensity, onProgress);
    }

    clampChannelsToUnit(denoised);

    return {
        buffer: createPcmBuffer(denoised, request.sampleRate),
        spectrogram: await computeSpectrogramChannelsAsync(denoised[0], request.sampleRate, request.spectrogramColumns)
    };
}

export function runDenoiseJob(request: DenoiseJobRequest, onProgress?: DenoiseProgress): Promise<DenoiseJobResult> {
    supersedeActiveJob('denoise');

    const workerInstance = getWorker();

    if (!workerInstance) {
        return runOnMainThread(request, onProgress);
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

        try {
            workerInstance.postMessage(
                { ...request, type: 'denoise', requestId: job.requestId },
                request.channels.map((channel) => channel.buffer as ArrayBuffer)
            );
        } catch (error) {
            if (activeDenoise === job) {
                activeDenoise = null;
            }
            reject(error);
        }
    });
}

export function runClipSpectrogramJob(request: ClipSpectrogramRequest): Promise<ClipSpectrogramResult> {
    supersedeActiveJob('clip');

    const workerInstance = getWorker();

    if (!workerInstance) {
        return (async () => {
            const channel = request.channel.slice(0);

            if (request.gain !== 1) {
                applyGainToChannels([channel], request.gain);
            }

            return { spectrogram: await computeSpectrogramChannelsAsync(channel, request.sampleRate, request.columns) };
        })();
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

        try {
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
        } catch (error) {
            if (activeClip === job) {
                activeClip = null;
            }
            reject(error);
        }
    });
}
