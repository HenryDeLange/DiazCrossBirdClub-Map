import { HourglassCog, Mic, Square } from 'lucide-react';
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
    const isProcessing = status === 'processing';

    return (
        <>
            <button
                type='button'
                className={`${styles.roundButton} ${isRecording ? styles.roundButtonRecording : ''} ${isProcessing ? styles.roundButtonProcessing : ''}`}
                onClick={isRecording ? onStop : onRecord}
                disabled={status === 'requesting' || isProcessing}
                title={isProcessing ? 'Processing recording' : isRecording ? 'Stop recording' : 'Start recording'}
                aria-label={isProcessing ? 'Processing recording' : isRecording ? 'Stop recording' : 'Start recording'}
            >
                {isProcessing ? <HourglassCog /> : isRecording ? <Square /> : <Mic />}
            </button>
            <p className={styles.metaLine}>
                {isRecording && <span className={styles.recordElapsed}>{formatTimestamp(elapsedSeconds)}</span>}
                {status === 'requesting' && <span className={styles.recordStatus}>Requesting microphone access…</span>}
                {status === 'processing' && <span className={styles.recordStatus}>Processing recording…</span>}
            </p>
        </>
    );
});