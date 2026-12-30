export type ShareDetails = {
    title: string;
    text: string;
    url: string;
}

export type ShareOutcome = 'shared' | 'copied' | 'prompted' | 'cancelled' | 'unavailable';

export async function shareUrl({ title, text, url }: ShareDetails): Promise<ShareOutcome> {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const canShare = (() => {
            if (typeof navigator.canShare !== 'function') {
                return true;
            }
            try {
                return navigator.canShare({ title, text, url });
            } catch {
                return false;
            }
        })();

        if (canShare) {
            try {
                await navigator.share({ title, text, url });
                return 'shared';
            } catch (error) {
                // The user dismissing the native share sheet is a cancellation,
                // not a failure: do not fall through to a copy prompt.
                if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError') {
                    return 'cancelled';
                }
            }
        }
    }

    return fallbackCopy(url);
}

async function fallbackCopy(url: string): Promise<ShareOutcome> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(url);
            if (typeof window !== 'undefined' && typeof window.alert === 'function') {
                window.alert('Link copied to clipboard.');
            }
            return 'copied';
        } catch {
            // Clipboard access failed: fall through to the manual copy prompt.
        }
    }

    if (typeof window !== 'undefined') {
        const response = window.prompt('Sharing failed. Copy this link:', url);
        return response === null ? 'cancelled' : 'prompted';
    }

    return 'unavailable';
}

export function getPageShareUrl(pathname: string, parameters: Record<string, string | number | undefined>): string {
    if (typeof window === 'undefined') {
        return pathname;
    }

    const url = new URL(window.location.href);
    url.pathname = pathname;
    url.search = '';

    Object.entries(parameters).forEach(([key, value]) => {
        if (value !== undefined && value !== '') {
            url.searchParams.set(key, String(value));
        }
    });

    return url.toString();
}