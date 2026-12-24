import { Mic, MicOff } from 'lucide-react';
import { memo } from 'react';
import type { PermissionDialog as PermissionDialogState } from './audioTypes';
import { isAndroidDevice, isStandaloneApp } from './audioUtils';
import styles from './AudioPage.module.css';

type MicrophonePermissionDialogProps = {
    dialog: PermissionDialogState;
    onClose: () => void;
    onContinue: () => void;
};

export const MicrophonePermissionDialog = memo(function MicrophonePermissionDialog({
    dialog,
    onClose,
    onContinue
}: Readonly<MicrophonePermissionDialogProps>) {
    if (!dialog) {
        return null;
    }

    if (dialog === 'explanation') {
        return (
            <div
                className={styles.dialogBackdrop}
                role='dialog'
                aria-modal='true'
                aria-labelledby='audio-permission-title'
                onClick={onClose}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        onClose();
                    }
                }}
            >
                <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
                    <div className={styles.dialogIcon}><Mic /></div>
                    <h2 id='audio-permission-title' className={styles.dialogTitle}>Allow microphone access</h2>
                    <p className={styles.dialogText}>This page records audio using your device microphone. Your browser will ask permission next — the audio is processed and saved on your device and nothing is uploaded.</p>
                    <div className={styles.dialogActions}>
                        <button type='button' className={styles.dialogSecondaryButton} onClick={onClose}>Not now</button>
                        <button type='button' className={styles.dialogPrimaryButton} onClick={onContinue}>Continue</button>
                    </div>
                </div>
            </div>
        );
    }

    // Blocked dialog
    return (
        <div
            className={styles.dialogBackdrop}
            role='dialog'
            aria-modal='true'
            aria-labelledby='audio-permission-title'
            onClick={onClose}
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    onClose();
                }
            }}
        >
            <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
                <div className={styles.dialogIcon}><MicOff /></div>
                <h2 id='audio-permission-title' className={styles.dialogTitle}>Microphone access is blocked</h2>
                <p className={styles.dialogText}>The browser has blocked the microphone for this site, so it has to be re-enabled in settings before recording can work:</p>
                {isStandaloneApp() ? (
                    <ol className={styles.dialogSteps}>
                        <li>Open this page in a regular browser tab — the app remembers its address, so a new tab lands on the same site.</li>
                        <li>In that tab, tap the padlock (or sliders) icon in the address bar.</li>
                        <li>Set microphone to <strong>Allow</strong>. The installed app shares this setting, so recording will work after reopening it.</li>
                    </ol>
                ) : (
                    <ol className={styles.dialogSteps}>
                        <li>Tap the padlock (or sliders) icon in the address bar.</li>
                        <li>Open site or permissions settings for this page.</li>
                        <li>Set microphone to <strong>Allow</strong>, then reload and try again.</li>
                    </ol>
                )}
                {isAndroidDevice() && (
                    <p className={styles.dialogText}>
                        Note for Android: if it still does not record, check the device-level permission too —
                Android Settings → Apps → Edge (or Chrome) → Permissions → Microphone, and make sure it is set to <strong>Allow</strong>.
                    </p>
                )}
                <div className={styles.dialogActions}>
                    <button
                        type='button'
                        className={styles.dialogPrimaryButton}
                        onClick={() => {
                            window.open(window.location.href, '_blank', 'noopener');
                            onClose();
                        }}
                    >
                        Open in browser
                    </button>
                    <button type='button' className={styles.dialogSecondaryButton} onClick={onClose}>Got it</button>
                </div>
            </div>
        </div>
    );
});