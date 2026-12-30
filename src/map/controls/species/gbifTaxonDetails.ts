import { throttledFetchWithRetry } from './throttledFetch';
import type { GbifTaxonNames } from './gbifOccurrenceNames';

// The fetch layer caches only completed species-detail responses, so
// concurrent callers for the same taxon would otherwise each enter the
// queue and issue their own request (e.g. the checklist's parallel
// name-resolution workers). Coalesce in-flight requests by taxon key and
// priority: one shared request serves all callers, and a caller aborting
// rejects only that caller instead of cancelling the shared request.
const inFlightTaxonRequests = new Map<string, Promise<GbifTaxonNames>>();

export async function fetchGbifTaxonDetails(
    taxonKey: number,
    signal: AbortSignal,
    priority: 'high' | 'background'
): Promise<GbifTaxonNames> {
    if (signal.aborted) {
        throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    }

    const key = `${priority}:${taxonKey}`;
    let sharedRequest = inFlightTaxonRequests.get(key);
    if (!sharedRequest) {
        sharedRequest = loadGbifTaxonDetails(taxonKey, priority);
        inFlightTaxonRequests.set(key, sharedRequest);
        const clearInFlight = () => {
            if (inFlightTaxonRequests.get(key) === sharedRequest) {
                inFlightTaxonRequests.delete(key);
            }
        };
        void sharedRequest.then(clearInFlight, clearInFlight);
    }

    return awaitWithCallerAbort(sharedRequest, signal);
}

async function loadGbifTaxonDetails(
    taxonKey: number,
    priority: 'high' | 'background'
): Promise<GbifTaxonNames> {
    const requestController = new AbortController();
    const timeoutId = setTimeout(
        () => requestController.abort(new DOMException('The GBIF species request timed out.', 'TimeoutError')),
        20_000
    );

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
    }
}

function awaitWithCallerAbort<T>(shared: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) {
        return Promise.reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    }
    return new Promise<T>((resolve, reject) => {
        const handleAbort = () => {
            reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
        };
        signal.addEventListener('abort', handleAbort, { once: true });
        shared.then(
            (value) => {
                signal.removeEventListener('abort', handleAbort);
                resolve(value);
            },
            (error: unknown) => {
                signal.removeEventListener('abort', handleAbort);
                reject(error);
            }
        );
    });
}
