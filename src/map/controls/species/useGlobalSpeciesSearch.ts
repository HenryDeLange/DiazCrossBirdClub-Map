import { useEffect, useState } from 'react';
import type { INatTaxon } from '../../iNatTypes';
import type { INatCount } from '../../iNatTypes';
import { throttledFetchWithRetry } from './throttledFetch';
import type { CommonNameLanguage, GbifSpecies } from './types';

type GlobalSearchResult = {
    inatResults: INatCount[];
    gbifResults: GbifSpecies[];
    loading: boolean;
    error: boolean;
    retry: () => void;
}

type SearchState = {
    key: string;
    inatResults: INatCount[];
    gbifResults: GbifSpecies[];
    error: boolean;
}

type INatTaxonSearchResponse = {
    results?: Array<INatTaxon & {
        observations_count?: number;
        is_active?: boolean;
        rank?: string;
        rank_level?: number;
    }>;
}

type GbifSpeciesSearchResponse = {
    results?: Array<{
        key?: number;
        speciesKey?: number;
        canonicalName?: string;
        scientificName?: string;
        vernacularName?: string;
        rank?: string;
        taxonomicStatus?: string;
        classKey?: number;
        kingdomKey?: number;
    }>;
}

type GbifSpeciesMatch = {
    usageKey?: number;
    speciesKey?: number;
    matchType?: string;
}

type ResolvedGbifSpecies = GbifSpecies & {
    commonName: string;
    scientificName: string;
    globalSearch: true;
}

export function useGlobalSpeciesSearch(
    source: 'inat' | 'gbif',
    query: string,
    commonNameLanguage: CommonNameLanguage,
    enabled: boolean
): GlobalSearchResult {
    const [retryVersion, setRetryVersion] = useState(0);
    const [state, setState] = useState<SearchState | null>(null);
    const trimmedQuery = query.trim();
    const searchKey = `${source}:${commonNameLanguage}:${trimmedQuery}:${retryVersion}`;

    useEffect(() => {
        if (!enabled || trimmedQuery.length === 0) {
            return;
        }

        const controller = new AbortController();
        const search = source === 'inat'
            ? searchGlobalINatTaxa(trimmedQuery, commonNameLanguage, controller.signal)
                .then((inatResults) => ({ inatResults, gbifResults: [] }))
            : searchGlobalGbifTaxa(trimmedQuery, controller.signal)
                .then((gbifResults) => ({ inatResults: [], gbifResults }));

        void search
            .then((results) => {
                if (!controller.signal.aborted) {
                    setState({ key: searchKey, ...results, error: false });
                }
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted) {
                    return;
                }
                console.error(`Error searching globally for ${source === 'inat' ? 'iNaturalist' : 'GBIF'} species:`, error);
                setState({ key: searchKey, inatResults: [], gbifResults: [], error: true });
            });

        return () => controller.abort();
    }, [commonNameLanguage, enabled, searchKey, source, trimmedQuery]);

    const currentState = state?.key === searchKey ? state : null;
    return {
        inatResults: currentState?.inatResults ?? [],
        gbifResults: currentState?.gbifResults ?? [],
        loading: enabled && trimmedQuery.length > 0 && currentState === null,
        error: currentState?.error ?? false,
        retry: () => setRetryVersion((current) => current + 1)
    };
}

async function searchGlobalINatTaxa(
    query: string,
    commonNameLanguage: CommonNameLanguage,
    signal: AbortSignal
): Promise<INatCount[]> {
    const params = new URLSearchParams({
        q: query,
        is_active: 'true',
        locale: commonNameLanguage,
        preferred_place_id: '6986',
        per_page: '50'
    });
    const response = await throttledFetchWithRetry(
        `https://api.inaturalist.org/v1/taxa?${params.toString()}`,
        { signal },
        'high'
    );
    if (!response.ok) {
        throw new Error(`iNaturalist global species search failed with status ${response.status}`);
    }
    const data = await response.json() as INatTaxonSearchResponse;
    if (!Array.isArray(data.results)) {
        throw new Error('iNaturalist global species search returned an invalid response.');
    }

    const seen = new Set<number | string>();
    return data.results.flatMap((taxon) => {
        if (taxon.is_active === false) {
            return [];
        }
        const key = taxon.id ?? taxon.name.toLowerCase();
        if (seen.has(key)) {
            return [];
        }
        seen.add(key);
        return [{
            count: typeof taxon.observations_count === 'number' ? taxon.observations_count : 0,
            taxon: {
                ...taxon,
                globalSearch: true
            }
        }];
    });
}

async function searchGlobalGbifTaxa(query: string, signal: AbortSignal): Promise<GbifSpecies[]> {
    const params = new URLSearchParams({
        q: query,
        status: 'ACCEPTED',
        limit: '50'
    });
    const response = await throttledFetchWithRetry(
        `https://api.gbif.org/v1/species/search?${params.toString()}`,
        { signal },
        'high'
    );
    if (!response.ok) {
        throw new Error(`GBIF global species search failed with status ${response.status}`);
    }
    const data = await response.json() as GbifSpeciesSearchResponse;
    if (!Array.isArray(data.results)) {
        throw new Error('GBIF global species search returned an invalid response.');
    }

    const seen = new Set<number>();
    const directResults = data.results.flatMap((taxon) => {
        const speciesKey = taxon.speciesKey ?? taxon.key;
        const scientificName = taxon.canonicalName?.trim() || taxon.scientificName?.trim();
        if (!Number.isSafeInteger(speciesKey)
            || speciesKey === undefined
            || !scientificName
            || (taxon.taxonomicStatus && taxon.taxonomicStatus.toUpperCase() !== 'ACCEPTED')
            || seen.has(speciesKey)) {
            return [];
        }
        seen.add(speciesKey);
        return [{
            speciesKey,
            commonName: taxon.vernacularName?.trim() || scientificName,
            scientificName,
            occurrenceCount: 0,
            globalSearch: true
        }];
    });
    if (directResults.length > 0) {
        return directResults;
    }

    const inatResults = await searchGlobalINatTaxa(query, 'en', signal);
    const resolved = await Promise.all(inatResults.slice(0, 20).map(async ({ taxon }) => {
        const match = await matchGbifSpecies(taxon.name, signal);
        if (!match) {
            return null;
        }
        return {
            speciesKey: match,
            commonName: taxon.preferred_common_name?.trim() || taxon.english_common_name?.trim() || taxon.name,
            scientificName: taxon.name,
            occurrenceCount: 0,
            globalSearch: true
        } satisfies ResolvedGbifSpecies;
    }));
    const validResults = resolved.filter((species): species is ResolvedGbifSpecies => species !== null);
    const resolvedKeys = new Set<number>();
    return validResults.filter((species) => {
        if (resolvedKeys.has(species.speciesKey)) {
            return false;
        }
        resolvedKeys.add(species.speciesKey);
        return true;
    });
}

async function matchGbifSpecies(scientificName: string, signal: AbortSignal): Promise<number | null> {
    const params = new URLSearchParams({ name: scientificName, strict: 'true' });
    const response = await throttledFetchWithRetry(
        `https://api.gbif.org/v1/species/match?${params.toString()}`,
        { signal },
        'high'
    );
    if (!response.ok) {
        throw new Error(`GBIF global species match failed with status ${response.status}`);
    }
    const match = await response.json() as GbifSpeciesMatch;
    const key = match.usageKey ?? match.speciesKey;
    if (!key || match.matchType === 'NONE') {
        return null;
    }
    return key;
}
