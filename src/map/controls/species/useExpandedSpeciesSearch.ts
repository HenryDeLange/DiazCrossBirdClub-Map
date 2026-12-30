import { useEffect, useState } from 'react';
import type { INatCount, INatSpeciesCount, INatTaxon } from '../../iNatTypes';
import { addGbifOccurrenceFilters } from './gbifOccurrenceFilters';
import { fetchGbifTaxonDetails } from './gbifTaxonDetails';
import { fetchINatSpeciesCounts } from './iNatSpeciesCounts';
import { matchesPartialNameSearch } from './partialNameSearch';
import { throttledFetchWithRetry } from './throttledFetch';
import type { CommonNameLanguage, GbifSpecies } from './types';

export type ExpandedSpeciesSearchScope =
    | { kind: 'radius'; latitude: number; longitude: number; radiusKm: number }
    | { kind: 'global' };

type ExpandedSearchResult = {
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

type GbifFacetResponse = {
    results?: Array<{
        speciesKey?: number;
        species?: string;
        scientificName?: string;
        acceptedScientificName?: string;
        vernacularName?: string;
    }>;
    facets?: Array<{
        field: string;
        counts: Array<{ name: string; count: number }>;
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

export function useExpandedSpeciesSearch(
    source: 'inat' | 'gbif',
    query: string,
    commonNameLanguage: CommonNameLanguage,
    enabled: boolean,
    scope: ExpandedSpeciesSearchScope
): ExpandedSearchResult {
    const [retryVersion, setRetryVersion] = useState(0);
    const [state, setState] = useState<SearchState | null>(null);
    const trimmedQuery = query.trim();
    const scopeKey = scope.kind === 'radius'
        ? `radius:${scope.latitude}:${scope.longitude}:${scope.radiusKm}`
        : 'global';
    const searchKey = `${source}:${commonNameLanguage}:${trimmedQuery}:${scopeKey}:${retryVersion}`;

    useEffect(() => {
        if (!enabled) {
            return;
        }

        const controller = new AbortController();
        const search = scope.kind === 'radius'
            ? source === 'inat'
                ? searchRadiusINatTaxa(trimmedQuery, commonNameLanguage, scope, controller.signal)
                    .then((inatResults) => ({ inatResults, gbifResults: [] }))
                : searchRadiusGbifTaxa(trimmedQuery, scope, controller.signal)
                    .then((gbifResults) => ({ inatResults: [], gbifResults }))
            : source === 'inat'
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
                console.error(`Error expanding ${source === 'inat' ? 'iNaturalist' : 'GBIF'} species search:`, error);
                setState({ key: searchKey, inatResults: [], gbifResults: [], error: true });
            });

        return () => controller.abort();
    }, [commonNameLanguage, enabled, scope, searchKey, source, trimmedQuery]);

    const currentState = state?.key === searchKey ? state : null;
    return {
        inatResults: currentState?.inatResults ?? [],
        gbifResults: currentState?.gbifResults ?? [],
        loading: enabled && currentState === null,
        error: currentState?.error ?? false,
        retry: () => setRetryVersion((current) => current + 1)
    };
}

async function searchRadiusINatTaxa(
    query: string,
    commonNameLanguage: CommonNameLanguage,
    scope: Extract<ExpandedSpeciesSearchScope, { kind: 'radius' }>,
    signal: AbortSignal
): Promise<INatCount[]> {
    const baseParams = {
        captive: 'false',
        iconic_taxa: 'Aves',
        locale: commonNameLanguage,
        preferred_place_id: '6986',
        lat: String(scope.latitude),
        lng: String(scope.longitude),
        radius: String(scope.radiusKm),
        verifiable: 'true',
        per_page: '500'
    };
    const fetchRadiusResults = async (includeQuery: boolean): Promise<INatCount[]> => {
        const params = new URLSearchParams(baseParams);
        if (includeQuery && query.trim().length > 0) {
            params.set('q', query);
        }
        const data = await fetchINatSpeciesCounts(
            `https://api.inaturalist.org/v1/observations/species_counts?${params.toString()}`,
            signal
        ) as INatSpeciesCount;

        const seen = new Set<number | string>();
        return data.results.flatMap((speciesCount) => {
            const taxon = speciesCount.taxon;
            if (!matchesPartialNameSearch([
                taxon.matched_term,
                taxon.preferred_common_name,
                taxon.english_common_name,
                taxon.name
            ], query)) {
                return [];
            }
            const key = taxon.id ?? taxon.name.toLowerCase();
            if (seen.has(key)) {
                return [];
            }
            seen.add(key);
            return [speciesCount];
        });
    };
    const directResults = await fetchRadiusResults(true);
    return directResults.length > 0
        ? directResults
        : fetchRadiusResults(false);
}

async function searchGlobalINatTaxa(
    query: string,
    commonNameLanguage: CommonNameLanguage,
    signal: AbortSignal
): Promise<INatCount[]> {
    if (query.trim().length === 0) {
        const params = new URLSearchParams({
            captive: 'false',
            iconic_taxa: 'Aves',
            locale: commonNameLanguage,
            preferred_place_id: '6986',
            verifiable: 'true',
            per_page: '500'
        });
        const data = await fetchINatSpeciesCounts(
            `https://api.inaturalist.org/v1/observations/species_counts?${params.toString()}`,
            signal
        ) as INatSpeciesCount;
        const seen = new Set<number | string>();
        return data.results.flatMap((speciesCount) => {
            const taxon = speciesCount.taxon;
            const key = taxon.id ?? taxon.name.toLowerCase();
            if (seen.has(key)) {
                return [];
            }
            seen.add(key);
            return [{
                ...speciesCount,
                taxon: {
                    ...taxon,
                    globalSearch: true
                }
            }];
        });
    }

    const params = new URLSearchParams({
        q: query,
        is_active: 'true',
        iconic_taxa: 'Aves',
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
        if (!matchesPartialNameSearch([
            taxon.matched_term,
            taxon.preferred_common_name,
            taxon.english_common_name,
            taxon.name
        ], query)) {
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

async function searchRadiusGbifTaxa(
    query: string,
    scope: Extract<ExpandedSpeciesSearchScope, { kind: 'radius' }>,
    signal: AbortSignal
): Promise<GbifSpecies[]> {
    const fetchRadiusResults = async (includeQuery: boolean): Promise<GbifSpecies[]> => {
        const params = new URLSearchParams({
            taxonKey: '212',
            taxonomicStatus: 'ACCEPTED',
            hasCoordinate: 'true',
            occurrenceStatus: 'PRESENT',
            geoDistance: `${scope.latitude},${scope.longitude},${scope.radiusKm}km`,
            facet: 'speciesKey',
            facetLimit: '50',
            limit: '300'
        });
        if (includeQuery && query.trim().length > 0) {
            params.set('q', query);
        }
        addGbifOccurrenceFilters(params);
        const response = await throttledFetchWithRetry(
            `https://api.gbif.org/v1/occurrence/search?${params.toString()}`,
            { signal },
            'high'
        );
        if (!response.ok) {
            throw new Error(`GBIF radius species search failed with status ${response.status}`);
        }
        const data = await response.json() as GbifFacetResponse;
        if (!Array.isArray(data.results) || !Array.isArray(data.facets)) {
            throw new Error('GBIF radius species search returned an invalid response.');
        }

        const occurrenceNames = new Map<number, { commonName?: string; scientificName: string }>();
        for (const result of data.results) {
            if (typeof result.speciesKey !== 'number' || !Number.isSafeInteger(result.speciesKey)) {
                continue;
            }
            const scientificName = result.species?.trim()
                || result.acceptedScientificName?.trim()
                || result.scientificName?.trim();
            if (!scientificName) {
                continue;
            }
            const currentName = occurrenceNames.get(result.speciesKey);
            const vernacularName = result.vernacularName?.trim();
            if (!currentName || (vernacularName && !currentName.commonName)) {
                occurrenceNames.set(result.speciesKey, {
                    commonName: vernacularName,
                    scientificName
                });
            }
        }

        const speciesCounts = data.facets.find((facet) => facet.field === 'SPECIES_KEY')?.counts ?? [];
        const parsedSpecies = speciesCounts.flatMap((item) => {
            const speciesKey = Number(item.name);
            if (!Number.isSafeInteger(speciesKey)) {
                return [];
            }
            const names = occurrenceNames.get(speciesKey);
            return [{
                speciesKey,
                commonName: names?.commonName,
                scientificName: names?.scientificName,
                occurrenceCount: item.count
            }];
        }).sort((first, second) => second.occurrenceCount - first.occurrenceCount);

        const unresolved = parsedSpecies.filter((species) => !species.commonName || !species.scientificName);
        const resolved = unresolved.length === 0
            ? parsedSpecies
            : await Promise.all(unresolved.map(async (species) => {
                try {
                    const taxon = await fetchGbifTaxonDetails(species.speciesKey, signal, 'high');
                    const scientificName = taxon.canonicalName?.trim() || taxon.scientificName?.trim();
                    if (!scientificName) {
                        return species;
                    }
                    return {
                        ...species,
                        commonName: taxon.vernacularName?.trim() || species.commonName || scientificName,
                        scientificName
                    };
                } catch (fetchError: unknown) {
                    if (signal.aborted) {
                        throw fetchError;
                    }
                    console.error(`Error fetching GBIF species details for ${species.speciesKey}:`, fetchError);
                    return species;
                }
            }));
        const resolvedByKey = new Map(resolved.map((species) => [species.speciesKey, species]));
        return parsedSpecies
            .map((species) => resolvedByKey.get(species.speciesKey) ?? species)
            .filter((species) => matchesPartialNameSearch([
                species.commonName,
                species.scientificName
            ], query));
    };

    const directResults = await fetchRadiusResults(true);
    if (directResults.length > 0) {
        return directResults;
    }

    const inatResults = await searchGlobalINatTaxa(query, 'en', signal);
    const resolvedResults = await Promise.all(inatResults.slice(0, 20).map(async ({ taxon }) => {
        const speciesKey = await matchGbifSpecies(taxon.name, signal);
        if (!speciesKey) {
            return null;
        }
        const countParams = new URLSearchParams({
            taxonKey: String(speciesKey),
            geoDistance: `${scope.latitude},${scope.longitude},${scope.radiusKm}km`,
            hasCoordinate: 'true',
            occurrenceStatus: 'PRESENT',
            limit: '0'
        });
        addGbifOccurrenceFilters(countParams);
        const countResponse = await throttledFetchWithRetry(
            `https://api.gbif.org/v1/occurrence/search?${countParams.toString()}`,
            { signal },
            'high'
        );
        if (!countResponse.ok) {
            throw new Error(`GBIF radius species count failed with status ${countResponse.status}`);
        }
        const countData = await countResponse.json() as { count?: number };
        return {
            speciesKey,
            commonName: taxon.preferred_common_name?.trim()
                || taxon.english_common_name?.trim()
                || taxon.name,
            scientificName: taxon.name,
            occurrenceCount: typeof countData.count === 'number' ? countData.count : 0
        } satisfies GbifSpecies;
    }));
    const validResults: GbifSpecies[] = resolvedResults.flatMap((species) => species ? [species] : []);
    const resolvedKeys = new Set<number>();
    const uniqueResults = validResults.filter((species) => {
        if (resolvedKeys.has(species.speciesKey)) {
            return false;
        }
        resolvedKeys.add(species.speciesKey);
        return true;
    });
    if (uniqueResults.length > 0) {
        return uniqueResults;
    }
    return fetchRadiusResults(false);
}

async function searchGlobalGbifOccurrenceFacets(signal: AbortSignal): Promise<GbifSpecies[]> {
    const params = new URLSearchParams({
        taxonKey: '212',
        taxonomicStatus: 'ACCEPTED',
        hasCoordinate: 'true',
        occurrenceStatus: 'PRESENT',
        facet: 'speciesKey',
        facetLimit: '50',
        limit: '300'
    });
    addGbifOccurrenceFilters(params);
    const response = await throttledFetchWithRetry(
        `https://api.gbif.org/v1/occurrence/search?${params.toString()}`,
        { signal },
        'high'
    );
    if (!response.ok) {
        throw new Error(`GBIF global species search failed with status ${response.status}`);
    }
    const data = await response.json() as GbifFacetResponse;
    if (!Array.isArray(data.results) || !Array.isArray(data.facets)) {
        throw new Error('GBIF global species search returned an invalid response.');
    }

    const occurrenceNames = new Map<number, { commonName?: string; scientificName: string }>();
    for (const result of data.results) {
        if (typeof result.speciesKey !== 'number' || !Number.isSafeInteger(result.speciesKey)) {
            continue;
        }
        const scientificName = result.species?.trim()
            || result.acceptedScientificName?.trim()
            || result.scientificName?.trim();
        if (!scientificName) {
            continue;
        }
        const vernacularName = result.vernacularName?.trim();
        const currentName = occurrenceNames.get(result.speciesKey);
        if (!currentName || (vernacularName && !currentName.commonName)) {
            occurrenceNames.set(result.speciesKey, {
                commonName: vernacularName,
                scientificName
            });
        }
    }

    const speciesCounts = data.facets.find((facet) => facet.field === 'SPECIES_KEY')?.counts ?? [];
    const parsedSpecies = speciesCounts.flatMap((item) => {
        const speciesKey = Number(item.name);
        if (!Number.isSafeInteger(speciesKey)) {
            return [];
        }
        const names = occurrenceNames.get(speciesKey);
        return [{
            speciesKey,
            commonName: names?.commonName,
            scientificName: names?.scientificName,
            occurrenceCount: item.count,
            globalSearch: true
        }];
    }).sort((first, second) => second.occurrenceCount - first.occurrenceCount);

    const unresolved = parsedSpecies.filter((species) => !species.commonName || !species.scientificName);
    const resolved = unresolved.length === 0
        ? parsedSpecies
        : await Promise.all(unresolved.map(async (species) => {
            try {
                const taxon = await fetchGbifTaxonDetails(species.speciesKey, signal, 'high');
                const scientificName = taxon.canonicalName?.trim() || taxon.scientificName?.trim();
                if (!scientificName) {
                    return species;
                }
                return {
                    ...species,
                    commonName: taxon.vernacularName?.trim() || species.commonName || scientificName,
                    scientificName
                };
            } catch (fetchError: unknown) {
                if (signal.aborted) {
                    throw fetchError;
                }
                console.error(`Error fetching GBIF global species details for ${species.speciesKey}:`, fetchError);
                return species;
            }
        }));
    const resolvedByKey = new Map(resolved.map((species) => [species.speciesKey, species]));
    return parsedSpecies.map((species) => resolvedByKey.get(species.speciesKey) ?? species);
}

async function searchGlobalGbifTaxa(query: string, signal: AbortSignal): Promise<GbifSpecies[]> {
    if (query.trim().length === 0) {
        return searchGlobalGbifOccurrenceFacets(signal);
    }

    const params = new URLSearchParams({
        q: query,
        status: 'ACCEPTED',
        highertaxon_key: '212',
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
            || taxon.classKey !== 212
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
    const matchingDirectResults = directResults.filter((species) => matchesPartialNameSearch([
        species.commonName,
        species.scientificName
    ], query));
    if (matchingDirectResults.length > 0) {
        return matchingDirectResults;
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
    const key = match.speciesKey ?? match.usageKey;
    if (!key || match.matchType === 'NONE') {
        return null;
    }
    return key;
}
