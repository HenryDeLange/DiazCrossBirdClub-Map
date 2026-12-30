import { useCallback, useEffect, useRef, useState } from 'react';

type BeforeInstallPromptEvent = Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type PwaInstallState = {
    canInstall: boolean;
    isInstalled: boolean;
    install: () => Promise<boolean>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let isCaptureInitialized = false;
const installStateListeners = new Set<() => void>();

export function initializePwaInstallPrompt(): void {
    if (isCaptureInitialized || typeof window === 'undefined') {
        return;
    }
    isCaptureInitialized = true;
    window.addEventListener('beforeinstallprompt', captureBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
}

export function usePwaInstall(): PwaInstallState {
    const [canInstall, setCanInstall] = useState(() => deferredInstallPrompt !== null);
    const [isInstalled, setIsInstalled] = useState(isAppInstalled);
    const isMountedRef = useRef(false);
    const isPromptingRef = useRef(false);

    useEffect(() => {
        initializePwaInstallPrompt();
        isMountedRef.current = true;
        const updateState = () => {
            setCanInstall(deferredInstallPrompt !== null);
            setIsInstalled(isAppInstalled());
        };
        installStateListeners.add(updateState);
        updateState();

        return () => {
            isMountedRef.current = false;
            installStateListeners.delete(updateState);
        };
    }, []);

    const install = useCallback(async (): Promise<boolean> => {
        if (!deferredInstallPrompt || isInstalled || isPromptingRef.current) {
            return false;
        }

        const installEvent = deferredInstallPrompt;
        isPromptingRef.current = true;

        try {
            await installEvent.prompt();
            const choice = await installEvent.userChoice;
            if (choice.outcome === 'accepted' && isMountedRef.current) {
                setIsInstalled(true);
            }
            return choice.outcome === 'accepted';
        }
        catch {
            return false;
        }
        finally {
            deferredInstallPrompt = null;
            isPromptingRef.current = false;
            if (isMountedRef.current) {
                setCanInstall(false);
            }
        }
    }, [isInstalled]);

    return { canInstall: canInstall && !isInstalled, isInstalled, install };
}

function isAppInstalled(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }

    const standaloneNavigator = window.navigator as Navigator & { standalone?: boolean };
    return window.matchMedia('(display-mode: standalone)').matches
        || standaloneNavigator.standalone === true
        || document.referrer.startsWith('android-app://');
}

function captureBeforeInstallPrompt(event: Event): void {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    if (!isAppInstalled()) {
        installStateListeners.forEach((listener) => listener());
    }
}

function handleAppInstalled(): void {
    deferredInstallPrompt = null;
    installStateListeners.forEach((listener) => listener());
}