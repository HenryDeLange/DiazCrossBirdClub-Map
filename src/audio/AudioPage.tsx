import { ArrowLeft, File } from 'lucide-react';
import { ClipControls } from './ClipControls';
import { getBasePathname } from '../appRouting';
import { MicrophonePermissionDialog } from './MicrophonePermissionDialog';
import { RecordingPlaceholder } from './RecordingPlaceholder';
import { SpectrogramGraphic } from './SpectrogramGraphic';
import styles from './AudioPage.module.css';
import type { Recording } from './audioTypes';
import { clipFileName } from './audioUtils';
import { useAudioEditor } from './useAudioEditor';
import { useAudioRecorder } from './useAudioRecorder';

type AudioEditorRecordingProps = {
    recording: Recording;
    onRerecord: () => void;
};

// Mounted once per recording (keyed by its id) so clip settings, denoise
// pipelines, previews, and the saved flag all start fresh per capture.
function AudioEditorRecording({ recording, onRerecord }: Readonly<AudioEditorRecordingProps>) {
    const editor = useAudioEditor(recording);
    // Changing the level invalidates an in-flight preview, so stop it before
    // the setting updates. The denoise toggles stop the preview inside the hook.
    const handleGainChange = (value: number) => {
        editor.stopPreview();
        editor.setGainPercent(value);
    };

    return (
        <>
            {editor.error && <p className={styles.error} role='alert'>{editor.error}</p>}

            <SpectrogramGraphic
                recording={recording}
                clipView={editor.clipView}
                clipViewKey={editor.clipViewKey}
                clipViewBusy={editor.clipViewBusy}
                trimStart={editor.trimStart}
                trimEnd={editor.trimEnd}
                denoisingBusy={editor.denoisingBusy}
                isPlaying={editor.isPlaying}
                frequencyAxis={editor.frequencyAxis}
                scale={editor.scale}
                previewAudioRef={editor.previewAudioRef}
                denoiseIntensity={editor.denoiseIntensity}
                onCycleDenoiseIntensity={editor.cycleDenoiseIntensity}
                pendingBands={editor.pendingBands}
                pendingBandsDirty={editor.pendingBandsDirty}
                onKeepBandAdd={editor.addKeepBand}
                onRemoveBandRange={editor.removeBandRange}
                onApplyKeepBands={editor.applyPendingKeepBands}
                onTrimStartChange={editor.setTrimStart}
                onTrimEndChange={editor.setTrimEnd}
                onStopPreview={editor.stopPreview}
                onSeek={editor.seekTo}
            />

            {/* File name preview below the spectrogram graphic, above the
                volume slider, aligned with its bottom-left corner. */}
            <div className={styles.fileNameLine}>
                <File className={styles.controlIcon} aria-hidden='true' />
                <span className={styles.fileNameText}>{clipFileName(recording.finishedAt)}</span>
            </div>

            <ClipControls
                gainPercent={editor.gainPercent}
                denoisingBusy={editor.denoisingBusy}
                isPlaying={editor.isPlaying}
                saved={editor.saved}
                onGainChange={handleGainChange}
                onPlayToggle={() => void editor.togglePlayback()}
                onSave={() => void editor.saveClip()}
                onRerecord={onRerecord}
            />
        </>
    );
}

export default function AudioPage() {
    const recorder = useAudioRecorder();
    const recording = recorder.recording;

    return (
        <main className={styles.page}>
            <header className={styles.topbar}>
                <div className={styles.toolbarRow}>
                    <div className={styles.brand}>
                        <a href={getBasePathname()} className={styles.ghostIconButton} title='Back to the birding map' aria-label='Back to the birding map'><ArrowLeft /></a>
                        <div className={styles.brandTitle}><strong>Audio</strong></div>
                    </div>
                </div>
            </header>

            <section className={styles.content}>
                <div className={styles.card} aria-live='polite'>
                    {recorder.error && <p className={styles.error} role='alert'>{recorder.error}</p>}

                    {recorder.status === 'ready' && recording ? (
                        <AudioEditorRecording
                            key={recording.id}
                            recording={recording}
                            onRerecord={recorder.discardRecording}
                        />
                    ) : (
                        <RecordingPlaceholder
                            status={recorder.status}
                            elapsedSeconds={recorder.elapsedSeconds}
                            onRecord={recorder.requestRecording}
                            onStop={recorder.stopRecording}
                        />
                    )}
                </div>
            </section>

            <MicrophonePermissionDialog
                dialog={recorder.permissionDialog}
                onClose={recorder.closePermissionDialog}
                onContinue={() => {
                    recorder.closePermissionDialog();
                    void recorder.startRecording();
                }}
            />
        </main>
    );
}