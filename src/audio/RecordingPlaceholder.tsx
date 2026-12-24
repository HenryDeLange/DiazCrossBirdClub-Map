import { Mic, Square } from 'lucide-react';
import { memo } from 'react';
import type { RecorderStatus } from './audioTypes';
import { formatTimestamp } from './audioUtils';
import styles from './AudioPage.module.css';

type RecordingPlaceholderProps = {
    status: RecorderStatus;
    elapsedSeconds: number;
    onRecord: () => void;
    onStop: () => void;
};

export const RecordingPlaceholder = memo(function RecordingPlaceholder({ status, elapsedSeconds, onRecord, onStop }: Readonly<RecordingPlaceholderProps>) {
    const isRecording = status === 'recording';

    return (
        <>
            <button
                type='button'
                className={`${styles.roundButton} ${isRecording ? styles.roundButtonRecording : ''}`}
                onClick={isRecording ? onStop : onRecord}
                disabled={status === 'requesting' || status === 'processing'}
                title={isRecording ? 'Stop recording' : 'Start recording'}
                aria-label={isRecording ? 'Stop recording' : 'Start recording'}
            >
                {isRecording ? <Square /> : <Mic />}
            </button>
            <p className={styles.metaLine}>
                {isRecording && <span className={styles.recordElapsed}>{formatTimestamp(elapsedSeconds)}</span>}
                {status === 'requesting' && 'Requesting microphone access…'}
                {status === 'processing' && 'Processing recording…'}
            </p>
        </>
    );
});