import { CircleCheck, Download, File, Loader, Mic, Pause, Play, Volume2 } from 'lucide-react';
import { memo, useState } from 'react';
import { gainStepPercent, maxGainPercent } from './audioUtils';
import type { SaveState } from './useAudioEditor';
import styles from './AudioPage.module.css';

type ClipControlsProps = {
    fileName: string;
    gainPercent: number;
    denoisingBusy: boolean;
    isPlaying: boolean;
    saveState: SaveState;
    onGainChange: (value: number) => void;
    onPlayToggle: () => void;
    onSave: () => void;
    onRerecord: () => void;
};

// Tapping the level icon snaps the clip back to the recorded volume.
const defaultGainPercent = 100;

export const ClipControls = memo(function ClipControls({
    fileName,
    gainPercent,
    denoisingBusy,
    isPlaying,
    saveState,
    onGainChange,
    onPlayToggle,
    onSave,
    onRerecord
}: Readonly<ClipControlsProps>) {
    const isSaving = saveState === 'preparing';
    const isBusy = denoisingBusy || isSaving;
    // Draft level while the slider is being dragged or held open: the clip
    // pipeline (and the spectrogram overlay redraw) only runs when the drag
    // finishes, so dragging stays responsive on slow devices.
    const [draftGain, setDraftGain] = useState<number | null>(null);
    const committedGain = draftGain ?? gainPercent;

    const commitDraftGain = () => {
        if (draftGain === null) {
            return;
        }

        const value = draftGain;
        setDraftGain(null);

        if (value !== gainPercent) {
            onGainChange(value);
        }
    };

    return (
        <>
            <div className={styles.sliderField}>
                <button
                    type='button'
                    className={styles.iconButton}
                    onClick={() => {
                        setDraftGain(null);
                        onGainChange(defaultGainPercent);
                    }}
                    disabled={isBusy || gainPercent === defaultGainPercent}
                    title='Reset the volume to 100%'
                    aria-label='Reset the volume to 100%'
                >
                    <Volume2 className={styles.controlIcon} aria-hidden='true' />
                </button>
                <input
                    aria-label='Clip volume'
                    type='range'
                    min={0}
                    max={maxGainPercent}
                    step={gainStepPercent}
                    value={committedGain}
                    disabled={isBusy}
                    onChange={(event) => setDraftGain(Number(event.target.value))}
                    onPointerUp={commitDraftGain}
                    onPointerCancel={commitDraftGain}
                    onBlur={commitDraftGain}
                />
                <span className={styles.controlValue}>{committedGain}%</span>
            </div>

            {/* File name preview below the volume slider, above the action
                buttons, so the user knows what gets saved. */}
            <div className={styles.fileNameLine}>
                <File className={styles.controlIcon} aria-hidden='true' />
                <span className={styles.fileNameText}>{fileName}</span>
            </div>

            <div className={styles.actions}>
                <button
                    type='button'
                    className={styles.actionButton}
                    onClick={onRerecord}
                    disabled={isBusy}
                    title='Discard this recording and record again'
                    aria-label='Discard this recording and record again'
                >
                    <Mic />
                </button>
                <button
                    type='button'
                    className={`${styles.actionButton} ${styles.primaryActionButton}`}
                    onClick={onPlayToggle}
                    disabled={isBusy}
                    title={isPlaying ? 'Stop preview' : 'Play the edited clip'}
                    aria-label={isPlaying ? 'Stop preview' : 'Play the edited clip'}
                >
                    {isPlaying ? <Pause /> : <Play />}
                </button>
                <button
                    type='button'
                    className={`${styles.actionButton} ${styles.outlineActionButton} ${isSaving ? styles.actionButtonSaving : ''} ${saveState === 'started' ? styles.actionButtonSaved : ''}`}
                    onClick={onSave}
                    disabled={isBusy}
                    title={isSaving ? 'Preparing clip for download' : 'Save the edited clip as a WAV file'}
                    aria-label={isSaving ? 'Preparing clip for download' : 'Save the edited clip as a WAV file'}
                >
                    {isSaving ? <Loader className={styles.saveSpinner} aria-hidden='true' /> : saveState === 'started' ? <CircleCheck className={styles.saveCheck} aria-hidden='true' /> : <Download aria-hidden='true' />}
                </button>
            </div>

            {/* Reserved space keeps the card from jumping; the two phases are
                separate states — busy while preparing, then a brief check
                once the file is handed to the browser. */}
            <p className={`${styles.saveStatus} ${isSaving ? styles.saveStatusPreparing : ''} ${saveState === 'started' ? styles.saveStatusStarted : ''}`} role='status' aria-live='polite'>
                {isSaving && <> <Loader className={styles.saveSpinner} aria-hidden='true' /> Preparing clip…</>}
                {saveState === 'started' && <> <CircleCheck className={styles.saveCheck} aria-hidden='true' /> Clip download started. Check your device downloads.</>}
            </p>
        </>
    );
});