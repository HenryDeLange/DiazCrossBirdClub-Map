import { Mic, MicOff } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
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
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const returnFocusRef = useRef<HTMLElement | null>(null);

    // Focus management: remember the opener, move focus into the dialog,
    // trap Tab inside it, handle Escape from any focused element (the
    // backdrop itself is not focusable), and restore focus on close.
    useEffect(() => {
        if (!dialog) {
            return;
        }

        returnFocusRef.current = document.activeElement as HTMLElement | null;
        const container = dialogRef.current;
        const firstControl = container?.querySelector<HTMLElement>('button:not([disabled])');

        if (firstControl) {
            firstControl.focus();
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
                return;
            }

            if (event.key !== 'Tab' || !container) {
                return;
            }

            const focusable = Array.from(
                container.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
            ).filter((element) => element.offsetParent !== null || element === document.activeElement);

            if (focusable.length === 0) {
                event.preventDefault();
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];

            if (event.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);

        return () => {
            document.removeEventListener('keydown', handleKeyDown, true);
            returnFocusRef.current?.focus?.();
            returnFocusRef.current = null;
        };
    }, [dialog, onClose]);

    if (!dialog) {
        return null;
    }

    if (dialog === 'explanation') {
        return (
            <div
                ref={dialogRef}
                className={styles.dialogBackdrop}
                role='dialog'
                aria-modal='true'
                aria-labelledby='audio-permission-title'
                onClick={onClose}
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
            ref={dialogRef}
            className={styles.dialogBackdrop}
            role='dialog'
            aria-modal='true'
            aria-labelledby='audio-permission-title'
            onClick={onClose}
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
