import { Clipboard, ClipboardCheck, ClipboardList } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type CopyToClipboardButtonProps = {
    text: string | null;
    textRef?: Readonly<{ current: string | null }>;
    enabled?: boolean;
    idleIcon?: 'clipboard' | 'list';
    className: string;
    copyLabel: string;
    copiedLabel: string;
    failedLabel: string;
}

export function CopyToClipboardButton({ text, textRef, enabled, idleIcon = 'clipboard', className, copyLabel, copiedLabel, failedLabel }: Readonly<CopyToClipboardButtonProps>) {
    const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
    const timeoutId = useRef<number | null>(null);
    const label = status === 'copied' ? copiedLabel : status === 'failed' ? failedLabel : copyLabel;
    const isEnabled = enabled ?? text !== null;
    const IdleIcon = idleIcon === 'list' ? ClipboardList : Clipboard;

    useEffect(() => () => {
        if (timeoutId.current !== null) {
            window.clearTimeout(timeoutId.current);
        }
    }, []);

    const handleCopy = async () => {
        const currentText = textRef?.current ?? text;
        if (!currentText) {
            return;
        }

        try {
            if (matchMedia('(pointer: coarse)').matches && copyTextWithSelection(currentText)) {
                setStatus('copied');
            }
            else if (navigator.clipboard?.writeText) {
                try {
                    await navigator.clipboard.writeText(currentText);
                    setStatus('copied');
                } catch {
                    if (!copyTextWithSelection(currentText)) {
                        throw new Error('Clipboard access is unavailable');
                    }
                    setStatus('copied');
                }
            }
            else if (!copyTextWithSelection(currentText)) {
                throw new Error('Clipboard access is unavailable');
            }
            else {
                setStatus('copied');
            }
        } catch {
            setStatus('failed');
        }

        if (timeoutId.current !== null) {
            window.clearTimeout(timeoutId.current);
        }
        timeoutId.current = window.setTimeout(() => {
            setStatus('idle');
            timeoutId.current = null;
        }, 1800);
    };

    return (
        <button type='button' className={className} onClick={() => void handleCopy()} disabled={!isEnabled} aria-label={label} title={label}>
            {status === 'copied' ? <ClipboardCheck size={18} aria-hidden='true' /> : <IdleIcon size={18} aria-hidden='true' />}
        </button>
    );
}

function copyTextWithSelection(text: string): boolean {
    const textarea = document.createElement('textarea');
    const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    textarea.value = text;
    textarea.readOnly = true;
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.inset = '0 auto auto -9999px';
    textarea.style.width = '1px';
    textarea.style.height = '1px';
    textarea.style.opacity = '0';
    document.body.append(textarea);

    try {
        textarea.focus({ preventScroll: true });
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        return document.execCommand('copy');
    } finally {
        textarea.remove();
        activeElement?.focus({ preventScroll: true });
    }
}