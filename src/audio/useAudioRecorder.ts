import { useCallback, useEffect, useRef, useState } from 'react';
import { closeDecodeContext, computeSpectrogramChannels, decodeAudioBlob, pickRecorderMimeType, SPECTROGRAM_COLUMNS } from './audioProcessing';
import type { PermissionDialog, Recording, RecorderStatus } from './audioTypes';
import { describeMicError, queryMicrophonePermission } from './audioUtils';

// Raw audio only for nature recording: disable all DSP the browser might
// apply (noise suppression, auto gain control, echo cancellation) and prefer
// a high sample rate so bird calls keep their detail.
const recorderAudioConstraints: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    sampleRate: 48000
};
const recorderBitRate = 192000;
const recorderTimeSliceMs = 250;
const elapsedUpdateIntervalMs = 200;

const secureContextError = 'Audio recording requires a secure connection. Open this site over https, or from localhost, then try again.';
const unsupportedBrowserError = 'Audio recording is not supported in this browser.';
const recorderFailureError = 'Recording failed unexpectedly. Please try again.';
const processingFailedError = 'The recording could not be processed. Please try recording again.';

export type AudioRecorderState = {
    status: RecorderStatus;
    error: string;
    recording: Recording | null;
    elapsedSeconds: number;
    permissionDialog: PermissionDialog;
    startRecording: () => Promise<void>;
    requestRecording: () => Promise<void>;
    stopRecording: () => void;
    discardRecording: () => void;
    closePermissionDialog: () => void;
};

export function useAudioRecorder(): AudioRecorderState {
    const [status, setStatus] = useState<RecorderStatus>('idle');
    const [error, setError] = useState('');
    const [recording, setRecording] = useState<Recording | null>(null);
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const [permissionDialog, setPermissionDialog] = useState<PermissionDialog>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const recordStartRef = useRef(0);
    const recordingIdRef = useRef(0);
    const wakeLockRef = useRef<WakeLockSentinel | null>(null);

    // Holds a screen Wake Lock for the whole capture so Android (and other
    // mobile) screens stay on instead of locking and interrupting the
    // recording. Unsupported browsers simply fall through: chunks still
    // arrive in 250 ms slices, so anything already captured survives a
    // background/lock suspension and is processed when the recorder stops.
    const acquireWakeLock = useCallback(async () => {
        if (!('wakeLock' in navigator) || wakeLockRef.current) {
            return;
        }

        try {
            const lock = await navigator.wakeLock.request('screen');
            wakeLockRef.current = lock;
            lock.addEventListener('release', () => {
                if (wakeLockRef.current === lock) {
                    wakeLockRef.current = null;
                }
            });
        } catch {
            // Unsupported or unavailable: recording continues without it.
        }
    }, []);

    const releaseWakeLock = useCallback(() => {
        void wakeLockRef.current?.release().catch(() => undefined);
        wakeLockRef.current = null;
    }, []);

    // The lock is released automatically when the page hides; re-acquire it
    // as soon as the page is visible again so a recording resumed from the
    // background keeps the screen awake.
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && recorderRef.current?.state === 'recording') {
                void acquireWakeLock();
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [acquireWakeLock]);

    useEffect(() => {
        return () => {
            releaseWakeLock();
            streamRef.current?.getTracks().forEach((track) => track.stop());

            if (recorderRef.current && recorderRef.current.state !== 'inactive') {
                recorderRef.current.stop();
            }

            closeDecodeContext();
        };
    }, [releaseWakeLock]);

    useEffect(() => {
        if (status !== 'recording') {
            return;
        }

        const interval = window.setInterval(() => {
            setElapsedSeconds((Date.now() - recordStartRef.current) / 1000);
        }, elapsedUpdateIntervalMs);

        return () => window.clearInterval(interval);
    }, [status]);

    const startRecording = useCallback(async () => {
        setError('');

        if (!window.isSecureContext) {
            setStatus('idle');
            setError(secureContextError);
            return;
        }

        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setStatus('idle');
            setError(unsupportedBrowserError);
            return;
        }

        setStatus('requesting');

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: recorderAudioConstraints });
            streamRef.current = stream;
            chunksRef.current = [];
            const mimeType = pickRecorderMimeType();
            const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: recorderBitRate } : undefined);
            recorderRef.current = recorder;

            recorder.onstart = () => {
                recordStartRef.current = Date.now();
                setElapsedSeconds(0);
                setStatus('recording');
                void acquireWakeLock();
            };

            recorder.onerror = () => {
                releaseWakeLock();
                stream.getTracks().forEach((track) => track.stop());
                streamRef.current = null;
                setStatus('idle');
                setError(recorderFailureError);
            };

            recorder.onstop = async () => {
                releaseWakeLock();
                // The capture ends here, even though decoding takes a moment:
                // this is the timestamp saved clips are named after.
                const finishedAt = new Date();
                stream.getTracks().forEach((track) => track.stop());
                streamRef.current = null;
                const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
                chunksRef.current = [];
                setStatus('processing');

                try {
                    const buffer = await decodeAudioBlob(blob);
                    recordingIdRef.current += 1;
                    setRecording({
                        id: recordingIdRef.current,
                        buffer,
                        spectrogram: computeSpectrogramChannels(buffer.getChannelData(0), buffer.sampleRate, SPECTROGRAM_COLUMNS),
                        duration: buffer.duration,
                        finishedAt
                    });
                    setStatus('ready');
                } catch {
                    setRecording(null);
                    setStatus('idle');
                    setError(processingFailedError);
                }
            };

            recorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    chunksRef.current.push(event.data);
                }
            };

            recorder.start(recorderTimeSliceMs);
        } catch (recordingError) {
            streamRef.current = null;
            setStatus('idle');
            const message = describeMicError(recordingError);

            if (message) {
                setError(message);
            } else {
                setPermissionDialog('blocked');
            }
        }
    }, [acquireWakeLock, releaseWakeLock]);

    const requestRecording = useCallback(async () => {
        setError('');

        if (!window.isSecureContext) {
            setStatus('idle');
            setError(secureContextError);
            return;
        }

        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setStatus('idle');
            setError(unsupportedBrowserError);
            return;
        }

        const permission = await queryMicrophonePermission();

        if (permission === 'granted') {
            await startRecording();
        } else if (permission === 'denied') {
            setPermissionDialog('blocked');
        } else {
            setPermissionDialog('explanation');
        }
    }, [startRecording]);

    const stopRecording = useCallback(() => {
        if (recorderRef.current && recorderRef.current.state === 'recording') {
            recorderRef.current.stop();
        }
    }, []);

    // The editor is mounted with the recording as its key, so clearing the
    // recording here also unmounts (and resets) every clip setting.
    const discardRecording = useCallback(() => {
        releaseWakeLock();
        recorderRef.current = null;
        setStatus('idle');
        setError('');
        setRecording(null);
    }, [releaseWakeLock]);

    const closePermissionDialog = useCallback(() => setPermissionDialog(null), []);

    return {
        status,
        error,
        recording,
        elapsedSeconds,
        permissionDialog,
        startRecording,
        requestRecording,
        stopRecording,
        discardRecording,
        closePermissionDialog
    };
}