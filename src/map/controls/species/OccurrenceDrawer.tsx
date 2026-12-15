import { ArrowLeft, CalendarDays, Clock3, Copyright, ExternalLink, Globe, Image, ImageDown, MapPin, Tag, User } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MapDrawer } from '../../components/MapDrawer';
import drawerStyles from '../../components/MapDrawer.module.css';
import type { SelectedOccurrenceScope } from '../../layers/SpeciesOccurrenceLayer';
import { addGbifOccurrenceFilters, getGbifDatasetLabel, isEligibleGbifOccurrence } from './gbifOccurrenceFilters';
import { parseOccurrenceImages, type GbifOccurrence } from './gbifOccurrenceImages';
import { getOccurrenceNames, getOccurrenceTaxonKey, needsOccurrenceTaxonNames, type GbifOccurrenceNameFields, type GbifTaxonNames } from './gbifOccurrenceNames';
import { fetchGbifTaxonDetails } from './gbifTaxonDetails';
import { fetchINatTaxonNames, type INatTaxonNames } from './iNatTaxonNames';
import { SpeciesImageViewer } from './SpeciesImageViewer';
import speciesStyles from './SpeciesListControl.module.css';
import { throttledFetchWithRetry } from './throttledFetch';
import type { ActiveSpeciesLayer, SpeciesImage, SpeciesLayerSelection } from './types';
import { VirtualizedGrid } from './VirtualizedGrid';
import styles from './OccurrenceDrawer.module.css';

type Occurrence = GbifOccurrence & GbifOccurrenceNameFields & {
    key: number;
    eventDate?: string;
    verbatimEventDate?: string;
    eventTime?: string;
    recordedBy?: string;
    references?: string;
    occurrenceID?: string;
    taxonID?: string | number;
    datasetKey?: string;
    datasetName?: string;
    identificationVerificationStatus?: string;
    identificationQualifier?: string;
    coordinateUncertaintyInMeters?: number;
    decimalLatitude?: number;
    decimalLongitude?: number;
    license?: string;
    rights?: string;
    rightsHolder?: string;
}

type OccurrencePage = {
    results?: Occurrence[];
    count?: number;
    endOfRecords?: boolean;
}

type INatDetails = {
    quality_grade?: string;
    captive?: boolean;
    taxon?: { name?: string; preferred_common_name?: string };
}

type OccurrenceDrawerProps = {
    scope: SelectedOccurrenceScope;
    species: SpeciesLayerSelection & { gbifTaxonKey: number };
    source: 'inat' | 'gbif';
    isOpen: boolean;
    onClose: () => void;
    onBack?: () => void;
    height: number;
    onHeightChange: (height: number) => void;
    activeSpeciesLayer: ActiveSpeciesLayer | null;
    onShowSpeciesLayer: (selection: SpeciesLayerSelection) => void;
    onClearSpeciesLayer: () => void;
}

const pageSize = 50;
const maximumOffset = 100_000;
const inatGbifDatasetKey = '50c9509d-22c7-4a22-a47d-8c48425ef4a7';
const observationPhotosOnlyStorageKey = 'observationPhotosOnly';

function getStoredPhotosOnly(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }
    return window.localStorage.getItem(observationPhotosOnlyStorageKey) === 'true';
}

function getOccurrenceScopeDescription(scope: SelectedOccurrenceScope): string {
    if (scope.kind === 'radius') {
        return `within ${scope.radiusKm.toLocaleString()} km`;
    }
    if (scope.kind === 'global') {
        return 'globally';
    }
    return scope.kind === 'bounds' ? 'in the visible map area' : 'for this hexagon';
}

export function OccurrenceDrawer({ scope, species, source, isOpen, onClose, onBack, height, onHeightChange, activeSpeciesLayer, onShowSpeciesLayer, onClearSpeciesLayer }: Readonly<OccurrenceDrawerProps>) {
    const [occurrences, setOccurrences] = useState<Occurrence[]>([]);
    const [totalCount, setTotalCount] = useState<number | null>(null);
    const [rawOffset, setRawOffset] = useState(0);
    const [endOfRecords, setEndOfRecords] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [photosOnly, setPhotosOnly] = useState(getStoredPhotosOnly);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [viewMode, setViewMode] = useState<'single' | 'grid'>('grid');
    const [isImageViewerOpen, setIsImageViewerOpen] = useState(false);
    const [viewerImageIndex, setViewerImageIndex] = useState(0);
    const [inatDetails, setINatDetails] = useState<{ key: number; details: INatDetails | null; error: boolean } | null>(null);
    const [datasetNames, setDatasetNames] = useState<Record<string, string | null>>({});
    const [taxonNames, setTaxonNames] = useState<Record<number, GbifTaxonNames | null>>({});
    const [inatTaxonNames, setINatTaxonNames] = useState<Record<number, INatTaxonNames | null>>({});
    const requestRef = useRef<AbortController | null>(null);
    const datasetControllerRef = useRef<AbortController | null>(null);
    const requestedDatasetsRef = useRef(new Set<string>());
    const taxonControllerRef = useRef<AbortController | null>(null);
    const requestedTaxaRef = useRef(new Set<number>());
    const inatTaxonControllerRef = useRef<AbortController | null>(null);
    const requestedINatTaxaRef = useRef(new Set<number>());
    const taxonQueueRef = useRef<number[]>([]);
    const taxonWorkersRef = useRef(0);
    const loadingRef = useRef(false);
    const rawOffsetRef = useRef(0);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const gridScrollTopRef = useRef(0);
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const observationHistoryEntryRef = useRef(false);

    useEffect(() => {
        window.localStorage.setItem(observationPhotosOnlyStorageKey, String(photosOnly));
    }, [photosOnly]);

    const searchGeometry = scope.kind === 'hex'
        ? scope.hex.geometry
        : scope.kind === 'bounds'
            ? scope.geometry
            : undefined;
    const searchGeoDistance = scope.kind === 'radius'
        ? `${scope.latitude},${scope.longitude},${scope.radiusKm}km`
        : undefined;
    const currentIndex = Math.min(selectedIndex, Math.max(0, occurrences.length - 1));
    const selected = occurrences[currentIndex];
    const images = useMemo(() => selected ? parseOccurrenceImages([selected]) : [], [selected]);
    const selectedSpecies = useMemo<SpeciesLayerSelection & { gbifTaxonKey: number }>(() => {
        if (!selected) {
            return species;
        }

        const inatObservationId = getINatObservationId(selected);
        return {
            ...species,
            externalUrl: inatObservationId
                ? `https://www.inaturalist.org/observations/${inatObservationId}`
                : `https://www.gbif.org/occurrence/${selected.key}`
        };
    }, [selected, species]);
    const limited = rawOffset >= maximumOffset && !endOfRecords;
    const hasMore = !endOfRecords && !limited;

    const processTaxonQueue = useCallback(function process(controller: AbortController) {
        while (!controller.signal.aborted && taxonWorkersRef.current < 6 && taxonQueueRef.current.length > 0) {
            const key = taxonQueueRef.current.shift();
            if (key === undefined) {
                return;
            }
            taxonWorkersRef.current += 1;
            void fetchGbifTaxonDetails(key, controller.signal, 'background')
                .then((taxon) => {
                    if (!controller.signal.aborted) {
                        setTaxonNames((current) => ({ ...current, [key]: taxon }));
                    }
                })
                .catch((fetchError: unknown) => {
                    if (!controller.signal.aborted) {
                        console.error(`Error fetching GBIF taxon ${key}:`, fetchError);
                        setTaxonNames((current) => ({ ...current, [key]: null }));
                    }
                })
                .finally(() => {
                    if (taxonControllerRef.current === controller) {
                        taxonWorkersRef.current -= 1;
                        process(controller);
                    }
                });
        }
    }, []);

    const loadPage = useCallback(async (): Promise<number> => {
        if (loadingRef.current || !isOpen || rawOffsetRef.current >= maximumOffset) {
            return 0;
        }
        loadingRef.current = true;
        const controller = new AbortController();
        requestRef.current = controller;
        setLoading(true);
        setError(false);
        try {
            while (!controller.signal.aborted && rawOffsetRef.current < maximumOffset) {
                const offset = rawOffsetRef.current;
                const limit = Math.min(pageSize, maximumOffset - offset);
                const params = new URLSearchParams({
                    taxonKey: String(species.gbifTaxonKey),
                    limit: String(limit),
                    offset: String(offset)
                });
                if (searchGeometry) {
                    params.set('geometry', searchGeometry);
                } else if (searchGeoDistance) {
                    params.set('geoDistance', searchGeoDistance);
                }
                addGbifOccurrenceFilters(params);
                if (source === 'inat') {
                    params.set('dataset_key', inatGbifDatasetKey);
                }
                if (photosOnly) {
                    params.set('mediaType', 'StillImage');
                }
                const response = await throttledFetchWithRetry(`https://api.gbif.org/v1/occurrence/search?${params.toString()}`, { signal: controller.signal }, 'high');
                if (!response.ok) {
                    throw new Error(`GBIF occurrence search failed with status ${response.status}`);
                }
                const page = await response.json() as OccurrencePage;
                if (!Array.isArray(page.results) || typeof page.count !== 'number'
                    || page.results.some((item) => typeof item.key !== 'number')) {
                    throw new Error('GBIF occurrence search returned an invalid response.');
                }
                if (controller.signal.aborted) {
                    return 0;
                }
                const nextOffset = offset + page.results.length;
                const finished = page.endOfRecords === true || page.results.length === 0
                    || (page.endOfRecords === undefined && page.results.length < limit)
                    || nextOffset >= page.count;
                const eligible = page.results.filter((occurrence) => isEligibleGbifOccurrence(occurrence)
                    && (!photosOnly || parseOccurrenceImages([occurrence]).length > 0));
                rawOffsetRef.current = nextOffset;
                setRawOffset(nextOffset);
                setTotalCount(page.count);
                setEndOfRecords(finished);
                if (eligible.length > 0) {
                    setOccurrences((current) => [...current, ...eligible].sort(compareOccurrencesNewestFirst));
                    return eligible.length;
                }
                if (finished) {
                    break;
                }
            }
            return 0;
        } catch (fetchError: unknown) {
            if (!controller.signal.aborted) {
                console.error('Error fetching GBIF occurrences in hexagon:', fetchError);
                setError(true);
            }
            return 0;
        } finally {
            if (requestRef.current === controller) {
                requestRef.current = null;
                loadingRef.current = false;
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }
    }, [isOpen, photosOnly, searchGeoDistance, searchGeometry, source, species.gbifTaxonKey]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }
        const start = window.setTimeout(() => void loadPage(), 0);
        return () => {
            window.clearTimeout(start);
            requestRef.current?.abort();
            requestRef.current = null;
            loadingRef.current = false;
        };
    }, [isOpen, loadPage]);

    useLayoutEffect(() => {
        if (viewMode !== 'grid') {
            return;
        }
        const frame = requestAnimationFrame(() => scrollRef.current?.scrollTo(0, gridScrollTopRef.current));
        return () => cancelAnimationFrame(frame);
    }, [viewMode]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }
        const controller = new AbortController();
        const requestedDatasets = requestedDatasetsRef.current;
        datasetControllerRef.current = controller;
        return () => {
            controller.abort();
            datasetControllerRef.current = null;
            requestedDatasets.clear();
        };
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }
        const controller = new AbortController();
        const requestedTaxa = requestedTaxaRef.current;
        const queue = taxonQueueRef.current;
        taxonControllerRef.current = controller;
        return () => {
            controller.abort();
            taxonControllerRef.current = null;
            requestedTaxa.clear();
            queue.length = 0;
            taxonWorkersRef.current = 0;
        };
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }
        const controller = new AbortController();
        const requestedTaxa = requestedINatTaxaRef.current;
        inatTaxonControllerRef.current = controller;
        return () => {
            controller.abort();
            inatTaxonControllerRef.current = null;
            requestedTaxa.clear();
        };
    }, [isOpen]);

    useEffect(() => {
        const controller = taxonControllerRef.current;
        if (!isOpen || !controller) {
            return;
        }
        for (const occurrence of occurrences) {
            const key = getOccurrenceTaxonKey(occurrence);
            if (key === undefined || !needsOccurrenceTaxonNames(occurrence)
                || requestedTaxaRef.current.has(key) || Object.hasOwn(taxonNames, key)) {
                continue;
            }
            requestedTaxaRef.current.add(key);
            taxonQueueRef.current.push(key);
        }
        processTaxonQueue(controller);
    }, [isOpen, occurrences, processTaxonQueue, taxonNames]);

    useEffect(() => {
        const controller = datasetControllerRef.current;
        if (!isOpen || !controller) {
            return;
        }
        const keys = new Set(occurrences.flatMap((occurrence) => {
            const key = occurrence.datasetKey?.trim();
            return key ? [key] : [];
        }));
        for (const key of keys) {
            if (requestedDatasetsRef.current.has(key) || Object.hasOwn(datasetNames, key)) {
                continue;
            }
            requestedDatasetsRef.current.add(key);
            void throttledFetchWithRetry(`https://api.gbif.org/v1/dataset/${encodeURIComponent(key)}`, { signal: controller.signal }, 'background')
                .then(async (response) => {
                    if (!response.ok) {
                        throw new Error(`GBIF dataset request failed with status ${response.status}`);
                    }
                    const dataset = await response.json() as { title?: string };
                    const title = typeof dataset.title === 'string' ? dataset.title.trim() : '';
                    if (!controller.signal.aborted) {
                        if (title) {
                            setDatasetNames((current) => ({ ...current, [key]: title }));
                        } else {
                            setDatasetNames((current) => ({ ...current, [key]: null }));
                        }
                    }
                })
                .catch((fetchError: unknown) => {
                    if (!controller.signal.aborted) {
                        console.error(`Error fetching GBIF dataset ${key}:`, fetchError);
                        setDatasetNames((current) => ({ ...current, [key]: null }));
                    }
                });
        }
    }, [datasetNames, isOpen, occurrences]);

    useEffect(() => {
        const controller = inatTaxonControllerRef.current;
        if (!isOpen || !controller) {
            return;
        }
        for (const occurrence of occurrences) {
            const taxonId = getOccurrenceINatTaxonId(occurrence);
            if (taxonId === undefined || requestedINatTaxaRef.current.has(taxonId)
                || Object.hasOwn(inatTaxonNames, taxonId)) {
                continue;
            }
            requestedINatTaxaRef.current.add(taxonId);
            void fetchINatTaxonNames(taxonId, controller.signal)
                .then((names) => {
                    if (!controller.signal.aborted) {
                        setINatTaxonNames((current) => ({ ...current, [taxonId]: names }));
                    }
                })
                .catch((fetchError: unknown) => {
                    if (!controller.signal.aborted) {
                        console.error(`Error fetching iNaturalist taxon ${taxonId}:`, fetchError);
                        setINatTaxonNames((current) => ({ ...current, [taxonId]: null }));
                    }
                });
        }
    }, [inatTaxonNames, isOpen, occurrences]);

    useEffect(() => {
        const sentinel = sentinelRef.current;
        const root = scrollRef.current;
        if (!isOpen || viewMode !== 'grid' || !sentinel || !root || !hasMore || loading || error) {
            return;
        }
        if (typeof IntersectionObserver === 'undefined') {
            const checkScroll = () => {
                if (root.scrollHeight - root.scrollTop - root.clientHeight < 400) {
                    void loadPage();
                }
            };
            root.addEventListener('scroll', checkScroll);
            window.addEventListener('resize', checkScroll);
            const frame = requestAnimationFrame(checkScroll);
            return () => {
                cancelAnimationFrame(frame);
                root.removeEventListener('scroll', checkScroll);
                window.removeEventListener('resize', checkScroll);
            };
        }
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                void loadPage();
            }
        }, { root, rootMargin: '0px 0px 400px 0px' });
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [error, hasMore, isOpen, loadPage, loading, occurrences.length, rawOffset, viewMode]);

    useEffect(() => {
        if (isOpen && occurrences.length === 0 && rawOffset > 0 && hasMore && !loading && !error) {
            void loadPage();
        }
    }, [error, hasMore, isOpen, loadPage, loading, occurrences.length, rawOffset]);

    useEffect(() => {
        if (!isOpen || viewMode !== 'single' || !selected) {
            return;
        }
        const inatId = getINatObservationId(selected);
        if (!inatId) {
            return;
        }
        const controller = new AbortController();
        void throttledFetchWithRetry(`https://api.inaturalist.org/v1/observations/${inatId}`, { signal: controller.signal }, 'visible')
            .then(async (response) => {
                if (!response.ok) {
                    throw new Error(`iNaturalist observation request failed with status ${response.status}`);
                }
                const data = await response.json() as { results?: INatDetails[] };
                if (!data.results?.[0]) {
                    throw new Error('iNaturalist observation response did not contain a record.');
                }
                if (!controller.signal.aborted) {
                    const details = data.results[0];
                    if (!isEligibleGbifOccurrence({
                        'http://unknown.org/captive_cultivated': details.captive,
                        quality_grade: details.quality_grade
                    })) {
                        setOccurrences((current) => current.filter((occurrence) => occurrence.key !== selected.key));
                        setSelectedIndex(0);
                        setViewMode('grid');
                    } else {
                        setINatDetails({ key: selected.key, details, error: false });
                    }
                }
            })
            .catch((fetchError: unknown) => {
                if (!controller.signal.aborted) {
                    console.error(`Error fetching iNaturalist observation ${inatId}:`, fetchError);
                    setINatDetails({ key: selected.key, details: null, error: true });
                }
            });
        return () => controller.abort();
    }, [isOpen, selected, viewMode]);

    const details = selected && inatDetails?.key === selected.key ? inatDetails.details : null;
    const selectedTaxonKey = selected && getOccurrenceTaxonKey(selected);
    const selectedINatTaxonId = selected && getOccurrenceINatTaxonId(selected);
    const selectedNames = selected && getOccurrenceNames(
        selected,
        selectedTaxonKey === undefined ? undefined : taxonNames[selectedTaxonKey],
        species,
        getPreferredOccurrenceTaxonNames(
            selectedINatTaxonId === undefined ? undefined : inatTaxonNames[selectedINatTaxonId],
            details?.taxon
        )
    );
    const selectedDateTime = selected ? getGbifDateTime(selected) : {};
    const selectedLocationDetail = selected ? getGbifLocationDetail(selected) : undefined;
    const selectedCoordinates = selected ? getGbifCoordinates(selected) : undefined;
    const selectedUser = selected?.recordedBy?.trim() || selected?.rightsHolder?.trim() || undefined;
    const selectedLicense = selected?.license?.trim() ? getRecordLicenseName(selected.license) : undefined;
    const countLabel = totalCount === null ? '' : `${totalCount.toLocaleString()} ${totalCount === 1 ? 'record' : 'records'}`;
    const failedTaxonKeys = new Set(occurrences.flatMap((occurrence) => {
        const key = getOccurrenceTaxonKey(occurrence);
        return key !== undefined && taxonNames[key] === null ? [key] : [];
    }));
    const failedINatTaxonIds = new Set(occurrences.flatMap((occurrence) => {
        const taxonId = getOccurrenceINatTaxonId(occurrence);
        return taxonId !== undefined && inatTaxonNames[taxonId] === null ? [taxonId] : [];
    }));

    const retryTaxonNames = () => {
        for (const key of failedTaxonKeys) {
            requestedTaxaRef.current.delete(key);
        }
        for (const taxonId of failedINatTaxonIds) {
            requestedINatTaxaRef.current.delete(taxonId);
        }
        setTaxonNames((current) => {
            const next = { ...current };
            for (const key of failedTaxonKeys) {
                delete next[key];
            }
            return next;
        });
        setINatTaxonNames((current) => {
            const next = { ...current };
            for (const taxonId of failedINatTaxonIds) {
                delete next[taxonId];
            }
            return next;
        });
    };

    const togglePhotosOnly = () => {
        requestRef.current?.abort();
        requestRef.current = null;
        loadingRef.current = false;
        rawOffsetRef.current = 0;
        gridScrollTopRef.current = 0;
        scrollRef.current?.scrollTo(0, 0);
        setOccurrences([]);
        setTotalCount(null);
        setRawOffset(0);
        setEndOfRecords(false);
        setLoading(true);
        setError(false);
        setSelectedIndex(0);
        setIsImageViewerOpen(false);
        setViewerImageIndex(0);
        setPhotosOnly((current) => !current);
    };

    const goToGrid = useCallback(() => {
        setIsImageViewerOpen(false);
        setViewerImageIndex(0);
        setViewMode('grid');
        window.requestAnimationFrame(() => scrollRef.current?.scrollTo(0, gridScrollTopRef.current));
        if (observationHistoryEntryRef.current) {
            observationHistoryEntryRef.current = false;
            window.history.back();
        }
    }, []);

    useEffect(() => {
        if (!isOpen || viewMode !== 'single') {
            return;
        }

        if (!observationHistoryEntryRef.current) {
            const currentState = window.history.state;
            const state = typeof currentState === 'object' && currentState !== null ? currentState : {};
            window.history.pushState({ ...state, drawer: 'occurrence', observationSingle: true }, '', window.location.href);
            observationHistoryEntryRef.current = true;
        }

        const handlePopState = () => {
            if (!observationHistoryEntryRef.current) {
                return;
            }
            const state = typeof window.history.state === 'object' && window.history.state !== null
                ? window.history.state as { observationSingle?: boolean }
                : {};
            if (state.observationSingle === true) {
                return;
            }
            observationHistoryEntryRef.current = false;
            setViewMode('grid');
            window.requestAnimationFrame(() => scrollRef.current?.scrollTo(0, gridScrollTopRef.current));
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            goToGrid();
        };

        window.addEventListener('popstate', handlePopState);
        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.removeEventListener('popstate', handlePopState);
            window.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [goToGrid, isOpen, viewMode]);

    useEffect(() => {
        if (!isOpen) {
            observationHistoryEntryRef.current = false;
        }
    }, [isOpen]);

    return (
        <MapDrawer
            isOpen={isOpen}
            onClose={onClose}
            onBack={viewMode === 'grid' ? onBack : undefined}
            backLabel={viewMode === 'grid' ? species.displayName : undefined}
            topbarAction={selected && viewMode === 'single' ? (
                <a href={`https://www.gbif.org/occurrence/${selected.key}`} target='_blank' rel='noreferrer' aria-label='Open GBIF record' title='Open GBIF record'><ExternalLink size={18} aria-hidden='true' /></a>
            ) : undefined}
            title={viewMode === 'single' && selected ? (
                <div className={styles.detailTitle}>
                    <button type='button' className='drawer-header-action' aria-label='Back to observation grid' title='Back to observation grid' onClick={goToGrid}><ArrowLeft size={18} aria-hidden='true' /></button>
                    <div className={styles.detailNames}>
                        <span className={styles.detailCommonName}>{selectedNames?.displayName}</span>
                        {selectedNames?.scientificName && selectedNames.scientificName !== selectedNames.displayName && (
                            <i className={styles.detailScientificName}>{selectedNames.scientificName}</i>
                        )}
                    </div>
                </div>
            ) : (
                <div className={speciesStyles.drawerTitle}>
                    GBIF Observations
                    {totalCount !== null && <span className={speciesStyles.speciesCount} title='GBIF total before client-side exclusions'>{countLabel}</span>}
                </div>
            )}
            headerAction={viewMode === 'grid' ? (
                <button
                    type='button'
                    className={`drawer-header-action ${styles.filterButton}`}
                    aria-label='Show only observations with photos'
                    aria-pressed={photosOnly}
                    title={photosOnly ? 'Show all observations' : 'Show only observations with photos'}
                    onClick={togglePhotosOnly}
                >
                    <Image size={18} aria-hidden='true' />
                </button>
            ) : undefined}
            height={height}
            onHeightChange={onHeightChange}
        >
            <div className={`${drawerStyles.content} ${styles.content}`} ref={scrollRef} data-species-scroll-root>
                {(failedTaxonKeys.size > 0 || failedINatTaxonIds.size > 0) && (
                    <p className={styles.note} role='status'>
                        Some taxon names could not be loaded. <button type='button' className='drawer-header-action' onClick={retryTaxonNames}>Retry</button>
                    </p>
                )}
                {loading && occurrences.length === 0 && <div className={drawerStyles.empty} role='status'>Loading observations...</div>}
                {error && occurrences.length === 0 && (
                    <div className={drawerStyles.empty} role='alert'>
                        <span>Observations could not be loaded. <button type='button' className='drawer-header-action' onClick={() => void loadPage()}>Retry</button></span>
                    </div>
                )}
                {!loading && !error && occurrences.length === 0 && (
                    <div className={drawerStyles.empty}>{limited
                        ? 'No eligible records were found within the first 100,000 GBIF records.'
                        : photosOnly
                            ? `No eligible observations with photos were found ${getOccurrenceScopeDescription(scope)}.`
                            : `No eligible records were found ${getOccurrenceScopeDescription(scope)}.`}</div>
                )}
                {selected && viewMode === 'single' && (
                    <div className={styles.single}>
                        <div className={styles.singleDateHeader}>
                            {(selectedDateTime.date || selectedDateTime.time) && (
                                <div className={styles.singleDateTime}>
                                    {selectedDateTime.date && (
                                        <span className={styles.dateValue}>
                                            <CalendarDays className={styles.inlineDateIcon} aria-hidden='true' />
                                            {selectedDateTime.date}
                                        </span>
                                    )}
                                    {selectedDateTime.time && (
                                        <span className={styles.timeValue}>
                                            <Clock3 className={styles.inlineTimeIcon} aria-hidden='true' />
                                            {selectedDateTime.time}
                                        </span>
                                    )}
                                </div>
                            )}
                            {selectedUser && (
                                <div className={styles.observer} title='Observer'>
                                    <User className={styles.observerIcon} aria-label='Observer' />
                                    <span>{selectedUser}</span>
                                </div>
                            )}
                        </div>
                        {images.length > 0 && (
                            <div className={styles.imageList} aria-label='Observation images'>
                                {images.map((image, index) => (
                                    <button
                                        key={image.id}
                                        type='button'
                                        className={styles.imageListButton}
                                        aria-label={`Open image ${index + 1} of ${images.length}`}
                                        title={`Open image ${index + 1} of ${images.length}`}
                                        onClick={() => {
                                            setViewerImageIndex(index);
                                            setIsImageViewerOpen(true);
                                        }}
                                    >
                                            <OccurrenceGridImage key={image.id} image={image} />
                                    </button>
                                ))}
                            </div>
                        )}
                        {inatDetails?.key === selected.key && inatDetails.error && <p className={styles.note} role='status'>iNaturalist details unavailable; showing GBIF data.</p>}
                        <dl className={styles.metadata}>
                            {selectedLocationDetail && (
                                <div className={styles.metadataRow}>
                                    <dt title='Locality'><MapPin className={styles.metadataIcon} aria-label='Locality' /></dt>
                                    <dd>{selectedLocationDetail}</dd>
                                </div>
                            )}
                            {selectedCoordinates && (
                                <div className={styles.metadataRow}>
                                    <dt title='GPS decimal degrees'><Globe className={`${styles.metadataIcon} ${styles.mutedMetadataIcon}`} aria-label='GPS decimal degrees' /></dt>
                                    <dd className={styles.coordinates}>{selectedCoordinates}</dd>
                                </div>
                            )}
                            {selectedLicense && (
                                <div className={styles.metadataRow}>
                                    <dt title='License'><Copyright className={`${styles.metadataIcon} ${styles.mutedMetadataIcon}`} aria-label='License' /></dt>
                                    <dd className={styles.licenseText}>{selectedLicense}</dd>
                                </div>
                            )}
                        </dl>
                    </div>
                )}
                {isImageViewerOpen && selected && images.length > 0 && (
                    <SpeciesImageViewer
                        images={images}
                        imageIndex={viewerImageIndex}
                        imageAlt={selectedNames?.displayName ?? 'Observation'}
                        species={selectedSpecies}
                        onShowSpeciesLayer={onShowSpeciesLayer}
                        activeSpeciesLayer={activeSpeciesLayer}
                        onClearSpeciesLayer={onClearSpeciesLayer}
                        additionalImagesLoading={false}
                        hasMoreImages={false}
                        loadingMoreImages={false}
                        loopNavigation
                        onSelectImage={setViewerImageIndex}
                        onClose={() => setIsImageViewerOpen(false)}
                    />
                )}
                {occurrences.length > 0 && viewMode === 'grid' && (
                    <VirtualizedGrid
                        items={occurrences}
                        scrollElementRef={scrollRef}
                        layout='observations'
                        className={speciesStyles.grid}
                        rowClassName={`${speciesStyles.virtualGridRow} ${styles.observationGridRow}`}
                        minItemWidth={104}
                        gap={10}
                        estimateRowSize={190}
                        getItemKey={(occurrence) => occurrence.key}
                        renderItem={(occurrence, index) => {
                            const image = parseOccurrenceImages([occurrence])[0];
                            const taxonKey = getOccurrenceTaxonKey(occurrence);
                            const inatTaxonId = getOccurrenceINatTaxonId(occurrence);
                            const names = getOccurrenceNames(
                                occurrence,
                                taxonKey === undefined ? undefined : taxonNames[taxonKey],
                                species,
                                inatTaxonId === undefined ? undefined : inatTaxonNames[inatTaxonId] ?? undefined
                            );
                            const source = getDatasetSource(occurrence, datasetNames);
                            const observationDateTime = getGbifDateTime(occurrence);
                            return (
                                <article className={`${speciesStyles.card} ${styles.gridCard}`}>
                                    {(observationDateTime.date || observationDateTime.time) && (
                                        <div className={styles.gridObservationMeta}>
                                            {observationDateTime.date && <span className={styles.gridObservationDate}>{observationDateTime.date}</span>}
                                            {observationDateTime.time && <span className={styles.gridObservationTime}>{observationDateTime.time}</span>}
                                        </div>
                                    )}
                                    <button
                                        type='button'
                                        className={styles.gridCardContent}
                                        aria-label={`View observation ${(index + 1).toLocaleString()} of ${countLabel}: ${names.displayName}`}
                                        onClick={() => { gridScrollTopRef.current = scrollRef.current?.scrollTop ?? 0; setSelectedIndex(index); setViewerImageIndex(0); setIsImageViewerOpen(false); setViewMode('single'); scrollRef.current?.scrollTo(0, 0); }}
                                    >
                                        <OccurrenceGridImage
                                            key={image?.id ?? `missing-${occurrence.key}`}
                                            image={image}
                                        />
                                        <strong className={`${speciesStyles.cardTitle} ${styles.observationCommonName}`}>{names.scientificName === names.displayName ? <i>{names.displayName}</i> : names.displayName}</strong>
                                        <div className={`${speciesStyles.cardMeta} ${styles.gridCardMeta}`}>
                                            {names.scientificName && names.scientificName !== names.displayName && <div className={speciesStyles.cardScientificRow}><i className={`${speciesStyles.cardScientific} ${styles.observationScientificName}`}>{names.scientificName}</i></div>}
                                        </div>
                                    </button>
                                    <span className={styles.gridSource} title={source.title}>{source.label}</span>
                                </article>
                            );
                        }}
                    />
                )}
                {occurrences.length > 0 && (viewMode === 'grid' || error || limited) && (
                    <div className={styles.more}>
                        {error && <span role='alert'>More records could not be loaded.</span>}
                        {limited && <span>GBIF search is limited to the first 100,000 records.</span>}
                        {error && hasMore && <button type='button' className='drawer-header-action' disabled={loading} onClick={() => void loadPage()}>Retry</button>}
                        {viewMode === 'grid' && hasMore && !error && <div ref={sentinelRef} role='status'>{loading ? 'Loading observations...' : ''}</div>}
                    </div>
                )}
            </div>
        </MapDrawer>
    );
}

function OccurrenceGridImage({ image }: Readonly<{ image: SpeciesImage | undefined }>) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const [usingFullUrl, setUsingFullUrl] = useState(false);

    if (!image || failed) {
        return (
            <span className={styles.gridImageFrame}>
                <span className={styles.placeholder} aria-label='No image available'>
                    <Tag className={styles.placeholderIcon} aria-hidden='true' />
                </span>
            </span>
        );
    }

    return (
        <span className={styles.gridImageFrame}>
            <img
                src={usingFullUrl ? image.fullUrl : image.thumbnailUrl}
                srcSet={!usingFullUrl && image.largeUrl && image.largeUrl !== image.thumbnailUrl
                    ? `${image.thumbnailUrl} 1x, ${image.largeUrl} 2x`
                    : undefined}
                alt=''
                loading='lazy'
                decoding='async'
                onLoad={() => setLoaded(true)}
                onError={() => {
                    if (image.thumbnailUrl !== image.fullUrl && !usingFullUrl) {
                        setUsingFullUrl(true);
                    } else {
                        setFailed(true);
                    }
                }}
                style={{ visibility: loaded ? 'visible' : 'hidden' }}
            />
            {!loaded && (
                <span className={styles.imageLoading} role='status' aria-label='Loading image'>
                    <ImageDown className={styles.loadingIcon} aria-hidden='true' />
                </span>
            )}
        </span>
    );
}

function getDatasetSource(occurrence: Occurrence, names: Record<string, string | null>): { label: string; title?: string } {
    const key = occurrence.datasetKey?.trim();
    const name = occurrence.datasetName?.trim() || (key ? names[key] : undefined);
    if (name) {
        return { label: getGbifDatasetLabel(name), title: name };
    }
    if (key) {
        return { label: names[key] === null ? 'Source unavailable' : 'Loading source...' };
    }
    return { label: 'Source not provided' };
}

function compareOccurrencesNewestFirst(first: Occurrence, second: Occurrence): number {
    const firstTimestamp = getOccurrenceTimestamp(first);
    const secondTimestamp = getOccurrenceTimestamp(second);
    if (firstTimestamp === secondTimestamp) {
        return 0;
    }
    return secondTimestamp - firstTimestamp;
}

function getOccurrenceTimestamp(occurrence: Occurrence): number {
    const timestampSource = occurrence.eventDate?.trim() || occurrence.verbatimEventDate?.trim();
    if (!timestampSource) {
        return Number.NEGATIVE_INFINITY;
    }

    const yearFirst = timestampSource.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]+(.+))?/);
    const dayFirst = timestampSource.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T\s]+(.+))?/);
    if (!yearFirst && !dayFirst) {
        const parsed = Date.parse(timestampSource);
        return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
    }

    const year = Number(yearFirst?.[1] ?? dayFirst?.[3]);
    const month = Number(yearFirst?.[2] ?? dayFirst?.[2]);
    const day = Number(yearFirst?.[3] ?? dayFirst?.[1]);
    const timeSource = (yearFirst?.[4] ?? dayFirst?.[4] ?? occurrence.eventTime)?.trim();
    const time = timeSource?.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i);
    let hours = Number(time?.[1] ?? 0);
    const minutes = Number(time?.[2] ?? 0);
    const seconds = Number(time?.[3] ?? 0);
    if (time?.[4]) {
        const isPm = time[4].toLowerCase() === 'pm';
        hours = hours % 12 + (isPm ? 12 : 0);
    }
    return Date.UTC(year, month - 1, day, hours, minutes, seconds);
}

function getGbifDateTime(occurrence: Occurrence): { date?: string; time?: string } {
    const verbatim = occurrence.verbatimEventDate?.trim();
    if (verbatim) {
        const separated = verbatim.match(/^((?:\d{4}[/-]\d{1,2}[/-]\d{1,2})|(?:\d{1,2}[/-]\d{1,2}[/-]\d{4}))\s+(.+)$/);
        if (separated) {
            return {
                date: separated[1],
                time: normalizeGbifTime(separated[2]) || normalizeGbifTime(occurrence.eventTime)
            };
        }
        return {
            date: verbatim,
            time: normalizeGbifTime(occurrence.eventTime)
        };
    }

    const eventDate = occurrence.eventDate?.trim();
    if (eventDate) {
        const [date, time] = eventDate.split('T');
        return {
            date: date || undefined,
            time: normalizeGbifTime(time) || normalizeGbifTime(occurrence.eventTime)
        };
    }
    return { time: normalizeGbifTime(occurrence.eventTime) };
}

function normalizeGbifTime(value: string | undefined): string | undefined {
    const trimmed = value?.trim();
    if (!trimmed) {
        return undefined;
    }
    const meridiem = trimmed.match(/^(\d{1,2}:\d{2}\s*[ap]\.?m\.?)/i);
    if (meridiem) {
        return meridiem[1].replace(/\s+/g, ' ').replace(/([ap])\.?m\.?$/i, (_match, period: string) => `${period.toUpperCase()}M`);
    }
    const clock = trimmed.match(/^(\d{1,2}:\d{2})(?::\d{2})?/);
    return clock?.[1] ?? trimmed;
}

function getGbifLocationDetail(occurrence: Occurrence): string | undefined {
    const locality = occurrence.verbatimLocality?.trim() || occurrence.locality?.trim();
    const province = occurrence.stateProvince?.trim();
    if (locality && province) {
        return `${locality} | ${province}`;
    }
    if (locality) {
        return locality;
    }
    return province || undefined;
}

function getGbifCoordinates(occurrence: Occurrence): string | undefined {
    if (typeof occurrence.decimalLatitude !== 'number' || typeof occurrence.decimalLongitude !== 'number') {
        return undefined;
    }
    if (!Number.isFinite(occurrence.decimalLatitude) || !Number.isFinite(occurrence.decimalLongitude)) {
        return undefined;
    }
    return `${occurrence.decimalLatitude.toFixed(5)}, ${occurrence.decimalLongitude.toFixed(5)}`;
}

function getRecordLicenseName(license: string): string {
    const value = license.trim();
    try {
        const url = new URL(value);
        const creativeCommons = url.pathname.match(/\/licenses\/([^/]+)\/([^/]+)(?:\/|$)/i);
        if (url.hostname.endsWith('creativecommons.org') && creativeCommons) {
            return `CC ${creativeCommons[1].toUpperCase()} ${creativeCommons[2]}`;
        }
        const ccZero = url.pathname.match(/\/publicdomain\/zero\/([^/]+)(?:\/|$)/i);
        if (url.hostname.endsWith('creativecommons.org') && ccZero) {
            return `CC0 ${ccZero[1]}`;
        }
        return value.length <= 60 ? value : 'Custom licence';
    } catch {
        return value;
    }
}

function getINatObservationId(occurrence: Occurrence): string | null {
    for (const value of [occurrence.references, occurrence.occurrenceID]) {
        if (!value) {
            continue;
        }
        try {
            const url = new URL(value);
            if (url.hostname === 'inaturalist.org' || url.hostname === 'www.inaturalist.org') {
                return /^\/observations\/(\d+)\/?$/.exec(url.pathname)?.[1] ?? null;
            }
        } catch {
            continue;
        }
    }
    return null;
}

function getOccurrenceINatTaxonId(occurrence: Occurrence): number | undefined {
    if (!getINatObservationId(occurrence)
        && !/iNaturalist/i.test(occurrence.datasetName ?? '')) {
        return undefined;
    }
    const taxonId = typeof occurrence.taxonID === 'number'
        ? occurrence.taxonID
        : Number(occurrence.taxonID);
    return Number.isSafeInteger(taxonId) && taxonId > 0 ? taxonId : undefined;
}

function getPreferredOccurrenceTaxonNames(
    cachedNames: INatTaxonNames | null | undefined,
    observationTaxon: INatDetails['taxon']
): INatTaxonNames | undefined {
    const scientificName = observationTaxon?.name?.trim() || cachedNames?.scientificName;
    if (!scientificName) {
        return undefined;
    }
    return {
        scientificName,
        commonName: observationTaxon?.preferred_common_name?.trim() || cachedNames?.commonName
    };
}
