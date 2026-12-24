import { Download, Eraser, File, Mic, Pause, Play, Volume2 } from 'lucide-react';
import { memo, useState } from 'react';
import { denoisePresets, gainStepPercent, maxGainPercent, narrowBands } from './audioUtils';
import type { DenoisePresetName } from './audioTypes';
import styles from './AudioPage.module.css';

type ClipControlsProps = {
    gainPercent: number;
    denoisePreset: DenoisePresetName;
    blockedBandIds: string[];
    denoisingBusy: boolean;
    isPlaying: boolean;
    saved: boolean;
    fileName: string;
    onGainChange: (value: number) => void;
    onDenoisePresetChange: (preset: DenoisePresetName) => void;
    onBlockedBandToggle: (id: string) => void;
    onPlayToggle: () => void;
    onSave: () => void;
    onRerecord: () => void;
};

// Tapping the level icon snaps the clip back to the recorded volume.
const defaultGainPercent = 100;

export const ClipControls = memo(function ClipControls({
    gainPercent,
    denoisePreset,
    blockedBandIds,
    denoisingBusy,
    isPlaying,
    saved,
    fileName,
    onGainChange,
    onDenoisePresetChange,
    onBlockedBandToggle,
    onPlayToggle,
    onSave,
    onRerecord
}: Readonly<ClipControlsProps>) {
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
                    disabled={denoisingBusy || gainPercent === defaultGainPercent}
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
                    disabled={denoisingBusy}
                    onChange={(event) => setDraftGain(Number(event.target.value))}
                    onPointerUp={commitDraftGain}
                    onPointerCancel={commitDraftGain}
                    onBlur={commitDraftGain}
                />
                <span className={styles.controlValue}>{committedGain}%</span>
            </div>

            <div className={styles.sliderField}>
                <Eraser className={styles.controlIcon} aria-hidden='true' />
                <div className={styles.controlBody}>
                    <span className={styles.controlLabel}>Noise reduction</span>
                    <div className={styles.toggleTabs} role='group' aria-label='Noise reduction strength'>
                        {denoisePresets.map((preset) => (
                            <button
                                key={preset.value}
                                type='button'
                                className={`${styles.toggleTab} ${denoisePreset === preset.value ? styles.toggleTabActive : ''}`}
                                aria-pressed={denoisePreset === preset.value}
                                disabled={denoisingBusy}
                                onClick={() => onDenoisePresetChange(preset.value)}
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>
                    {denoisePreset !== 'off' && (
                        <div className={styles.toggleTabs} role='group' aria-label='Blocked frequency bands'>
                            {narrowBands.map((band) => {
                                const blocked = blockedBandIds.includes(band.id);

                                return (
                                    <button
                                        key={band.id}
                                        type='button'
                                        className={`${styles.toggleTab} ${styles.toggleChip} ${blocked ? styles.toggleTabActive : ''}`}
                                        aria-pressed={blocked}
                                        disabled={denoisingBusy}
                                        onClick={() => onBlockedBandToggle(band.id)}
                                    >
                                        {band.label}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            <div className={styles.fileNameLine}>
                <File className={styles.controlIcon} aria-hidden='true' />
                <span className={styles.fileNameText}>{fileName}</span>
            </div>

            <div className={styles.actions}>
                <button
                    type='button'
                    className={styles.actionButton}
                    onClick={onRerecord}
                    disabled={denoisingBusy}
                    title='Discard this recording and record again'
                    aria-label='Discard this recording and record again'
                >
                    <Mic />
                </button>
                <button
                    type='button'
                    className={`${styles.actionButton} ${styles.primaryActionButton}`}
                    onClick={onPlayToggle}
                    disabled={denoisingBusy}
                    title={isPlaying ? 'Stop preview' : 'Play the edited clip'}
                    aria-label={isPlaying ? 'Stop preview' : 'Play the edited clip'}
                >
                    {isPlaying ? <Pause /> : <Play />}
                </button>
                <button
                    type='button'
                    className={`${styles.actionButton} ${styles.outlineActionButton}`}
                    onClick={onSave}
                    disabled={denoisingBusy}
                    title='Save the edited clip as a WAV file'
                    aria-label='Save the edited clip as a WAV file'
                >
                    <Download />
                </button>
            </div>

            {saved && <p className={styles.savedMessage}>Clip download started. Check your device downloads.</p>}
        </>
    );
});