export function getSafeExternalUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.trim() === '') {
        return null;
    }

    try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:' ? value : null;
    }
    catch {
        return null;
    }
}
