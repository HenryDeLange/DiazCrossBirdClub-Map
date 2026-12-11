import { throttledFetchWithRetry } from './throttledFetch';
import type { GbifTaxonNames } from './gbifOccurrenceNames';

export async function fetchGbifTaxonDetails(
    taxonKey: number,
    signal: AbortSignal,
    priority: 'high' | 'background'
): Promise<GbifTaxonNames> {
    const requestController = new AbortController();
    const handleAbort = () => requestController.abort(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    const timeoutId = setTimeout(
        () => requestController.abort(new DOMException('The GBIF species request timed out.', 'TimeoutError')),
        20_000
    );
    if (signal.aborted) {
        handleAbort();
    } else {
        signal.addEventListener('abort', handleAbort, { once: true });
    }

    try {
        const response = await throttledFetchWithRetry(
            `https://api.gbif.org/v1/species/${taxonKey}`,
            { signal: requestController.signal },
            priority
        );
        if (!response.ok) {
            throw new Error(`GBIF species request failed with status ${response.status}`);
        }
        const taxon = await response.json() as GbifTaxonNames;
        if (!taxon.canonicalName && !taxon.scientificName) {
            throw new Error(`GBIF species response did not include a name for ${taxonKey}`);
        }
        return taxon;
    } finally {
        clearTimeout(timeoutId);
        signal.removeEventListener('abort', handleAbort);
    }
}
