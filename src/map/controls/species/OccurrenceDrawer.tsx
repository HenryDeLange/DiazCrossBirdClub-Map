import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Clock3, Copyright, ExternalLink, Globe, Image, ImageDown, MapPin, Tag, User, Volume2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { MapDrawer } from '../../components/MapDrawer';
import drawerStyles from '../../components/MapDrawer.module.css';
import type { SelectedOccurrenceScope } from '../../layers/SpeciesOccurrenceLayer';
import { addGbifOccurrenceFilters, getGbifDatasetLabel, isEligibleGbifOccurrence } from './gbifOccurrenceFilters';
import { parseOccurrenceAudios, parseOccurrenceImages, parseOccurrenceMedia, type GbifOccurrence } from './gbifOccurrenceImages';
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

type OccurrenceLoadPlan = {
    total: number | null;
    seenKeys: Set<number>;
    probedWindows: Set<string>;
    nextLeaf: DateWindow | null;
    pendingWindows: DateWindow[];
    undatedScanned: boolean;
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

const fetchBatchSize = 300;
const earliestYear = 1970;
const futureYearCount = 5;
// GBIF serves at most the first 100,000 offset records of a search; stay
// within that bound when paging a single busy day or scanning undated data.
const maximumFetchOffset = 100_000;
const undatedScanLimit = 100_000;
const inatGbifDatasetKey = '50c9509d-22c7-4a22-a47d-8c48425ef4a7';
const observationPhotosOnlyStorageKey = 'observationPhotosOnly';
const observationAudioOnlyStorageKey = 'observationAudioOnly';
const minimumSingleSwipeDistance = 56;
const singleSwipeTransitionDuration = 180;

function getStoredPhotosOnly(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }
    return window.localStorage.getItem(observationPhotosOnlyStorageKey) === 'true';
}

function getStoredAudioOnly(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }
    return window.localStorage.getItem(observationAudioOnlyStorageKey) === 'true';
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
    const [endOfRecords, setEndOfRecords] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [photosOnly, setPhotosOnly] = useState(getStoredPhotosOnly);
    const [audioOnly, setAudioOnly] = useState(() => getStoredPhotosOnly() ? false : getStoredAudioOnly());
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
    const planRef = useRef<OccurrenceLoadPlan | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const gridScrollTopRef = useRef(0);
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const observationHistoryEntryRef = useRef(false);
    const singleSwipeViewportRef = useRef<HTMLDivElement | null>(null);
    const singlePointerRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
    const singleSwipeAxisRef = useRef<'horizontal' | 'vertical' | null>(null);
    const singleSwipeTransitionRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
    const singleSwipeActionRef = useRef<'previous' | 'next' | 'settle' | null>(null);
    const [singleSwipeOffset, setSingleSwipeOffset] = useState(0);
    const [isSingleSwipeSettling, setIsSingleSwipeSettling] = useState(false);

    useEffect(() => {
        window.localStorage.setItem(observationPhotosOnlyStorageKey, String(photosOnly));
    }, [photosOnly]);

    useEffect(() => {
        window.localStorage.setItem(observationAudioOnlyStorageKey, String(audioOnly));
    }, [audioOnly]);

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
    const images = useMemo(() => selected ? parseOccurrenceMedia([selected]) : [], [selected]);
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
    const hasMore = !endOfRecords;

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

    const fetchOccurrencePage = useCallback(async (
        controller: AbortController,
        options: { eventDate?: string; limit: number; offset: number }
    ): Promise<OccurrencePage> => {
        const params = new URLSearchParams({
            taxonKey: String(species.gbifTaxonKey),
            limit: String(options.limit),
            offset: String(options.offset)
        });
        if (options.eventDate) {
            params.set('eventDate', options.eventDate);
        }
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
        } else if (audioOnly) {
            params.set('mediaType', 'Sound');
        }
        const response = await throttledFetchWithRetry(
            `https://api.gbif.org/v1/occurrence/search?${params.toString()}`,
            { signal: controller.signal },
            'high'
        );
        if (!response.ok) {
            throw new Error(`GBIF occurrence search failed with status ${response.status}`);
        }
        const page = await response.json() as OccurrencePage;
        if (!Array.isArray(page.results) || typeof page.count !== 'number'
            || page.results.some((item) => typeof item.key !== 'number')) {
            throw new Error('GBIF occurrence search returned an invalid response.');
        }
        return page;
    }, [audioOnly, photosOnly, searchGeoDistance, searchGeometry, source, species.gbifTaxonKey]);

    const loadPage = useCallback(async (): Promise<number> => {
        if (loadingRef.current || !isOpen) {
            return 0;
        }
        loadingRef.current = true;
        const controller = new AbortController();
        requestRef.current = controller;
        setLoading(true);
        setError(false);
        try {
            if (!planRef.current) {
                const totalPage = await fetchOccurrencePage(controller, { limit: 0, offset: 0 });
                if (controller.signal.aborted || typeof totalPage.count !== 'number') {
                    return 0;
                }
                planRef.current = {
                    total: totalPage.count,
                    seenKeys: new Set(),
                    probedWindows: new Set(),
                    nextLeaf: null,
                    pendingWindows: [],
                    undatedScanned: false
                };
                setTotalCount(totalPage.count);
            }
            const plan = planRef.current;
            if (!plan) {
                return 0;
            }
            while (!controller.signal.aborted) {
                if (plan.total !== null && plan.seenKeys.size >= plan.total) {
                    plan.nextLeaf = null;
                    plan.undatedScanned = true;
                    setEndOfRecords(true);
                    return 0;
                }
                if (plan.nextLeaf === null) {
                    plan.nextLeaf = await findNextLoadLeaf(controller, plan, fetchOccurrencePage);
                    if (controller.signal.aborted) {
                        return 0;
                    }
                    if (plan.nextLeaf === null) {
                        if (!plan.undatedScanned) {
                            return loadUndatedOccurrences(
                                controller,
                                plan,
                                fetchOccurrencePage,
                                (batch) => setOccurrences((current) => [...current, ...batch]),
                                () => setEndOfRecords(true),
                                photosOnly,
                                audioOnly
                            );
                        }
                        setEndOfRecords(true);
                        return 0;
                    }
                }
                const leaf = plan.nextLeaf;
                const batch = await fetchDateWindow(
                    controller,
                    leaf,
                    plan,
                    fetchOccurrencePage,
                    photosOnly,
                    audioOnly
                );
                if (controller.signal.aborted) {
                    return 0;
                }
                // Only clear the leaf once its fetch succeeded; if the fetch
                // threw, the leaf stays queued so a retry resumes it. The
                // fetch only merges its seen keys on success, so no rows are
                // lost or double-counted across the retry.
                plan.nextLeaf = null;
                if (batch.length > 0) {
                    setOccurrences((current) => [...current, ...batch]);
                    return batch.length;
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
    }, [audioOnly, fetchOccurrencePage, isOpen, photosOnly]);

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
    }, [error, hasMore, isOpen, loadPage, loading, occurrences.length, viewMode]);

    useEffect(() => {
        if (isOpen && occurrences.length === 0 && hasMore && !loading && !error && totalCount !== null) {
            void loadPage();
        }
    }, [error, hasMore, isOpen, loadPage, loading, occurrences.length, totalCount]);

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
    const previousOccurrenceIndex = currentIndex > 0 ? currentIndex - 1 : null;
    const nextOccurrenceIndex = currentIndex < occurrences.length - 1 ? currentIndex + 1 : null;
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

    const resetMediaFilter = (nextPhotosOnly: boolean, nextAudioOnly: boolean) => {
        requestRef.current?.abort();
        requestRef.current = null;
        loadingRef.current = false;
        planRef.current = null;
        gridScrollTopRef.current = 0;
        scrollRef.current?.scrollTo(0, 0);
        setOccurrences([]);
        setTotalCount(null);
        setEndOfRecords(false);
        setLoading(true);
        setError(false);
        setSelectedIndex(0);
        setIsImageViewerOpen(false);
        setViewerImageIndex(0);
        setPhotosOnly(nextPhotosOnly);
        setAudioOnly(nextAudioOnly);
    };

    const togglePhotosOnly = () => {
        resetMediaFilter(!photosOnly, false);
    };

    const toggleAudioOnly = () => {
        resetMediaFilter(false, !audioOnly);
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

    const clearSingleSwipeTransition = () => {
        if (singleSwipeTransitionRef.current !== null) {
            window.clearTimeout(singleSwipeTransitionRef.current);
            singleSwipeTransitionRef.current = null;
        }
    };

    const finishSingleSwipeTransition = () => {
        clearSingleSwipeTransition();
        const action = singleSwipeActionRef.current;
        singleSwipeActionRef.current = null;
        if (action === 'previous' && previousOccurrenceIndex !== null) {
            setSelectedIndex(previousOccurrenceIndex);
            scrollRef.current?.scrollTo(0, 0);
        } else if (action === 'next' && nextOccurrenceIndex !== null) {
            setSelectedIndex(nextOccurrenceIndex);
            scrollRef.current?.scrollTo(0, 0);
        }
        setSingleSwipeOffset(0);
        setIsSingleSwipeSettling(false);
    };

    const openOccurrenceAtIndex = (index: number, rememberGridPosition = false) => {
        if (index < 0 || index >= occurrences.length) {
            return;
        }
        if (rememberGridPosition) {
            gridScrollTopRef.current = scrollRef.current?.scrollTop ?? 0;
        }
        clearSingleSwipeTransition();
        setSelectedIndex(index);
        setViewerImageIndex(0);
        setIsImageViewerOpen(false);
        setSingleSwipeOffset(0);
        setIsSingleSwipeSettling(false);
        setViewMode('single');
        scrollRef.current?.scrollTo(0, 0);
    };

    const handleSinglePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (isSingleSwipeSettling || (event.pointerType === 'mouse' && event.button !== 0)) {
            return;
        }
        if (event.target instanceof Element
            && event.target.closest('button, a, input, select, textarea, [role="button"], [contenteditable], [data-drawer-swipe-ignore]')) {
            return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        singlePointerRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        singleSwipeAxisRef.current = null;
        setSingleSwipeOffset(0);
    };

    const handleSinglePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const pointer = singlePointerRef.current;
        if (!pointer || pointer.pointerId !== event.pointerId) {
            return;
        }
        const deltaX = event.clientX - pointer.x;
        const deltaY = event.clientY - pointer.y;
        if (singleSwipeAxisRef.current === null && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 8) {
            singleSwipeAxisRef.current = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical';
        }
        if (singleSwipeAxisRef.current === 'horizontal') {
            if (event.cancelable) {
                event.preventDefault();
            }
            setSingleSwipeOffset(deltaX);
        }
    };

    const handleSinglePointerEnd = (event: ReactPointerEvent<HTMLDivElement>, allowSwipe: boolean) => {
        const pointer = singlePointerRef.current;
        if (!pointer || pointer.pointerId !== event.pointerId) {
            return;
        }
        const deltaX = event.clientX - pointer.x;
        const deltaY = event.clientY - pointer.y;
        let action: 'previous' | 'next' | 'settle' = 'settle';
        if (
            allowSwipe
            && singleSwipeAxisRef.current !== 'vertical'
            && Math.abs(deltaX) >= minimumSingleSwipeDistance
            && Math.abs(deltaX) > Math.abs(deltaY)
        ) {
            if (deltaX < 0 && nextOccurrenceIndex !== null) {
                action = 'next';
            } else if (deltaX > 0 && previousOccurrenceIndex !== null) {
                action = 'previous';
            }
        }

        singlePointerRef.current = null;
        singleSwipeAxisRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }

        clearSingleSwipeTransition();
        singleSwipeActionRef.current = action;
        setIsSingleSwipeSettling(true);
        if (action === 'previous') {
            setSingleSwipeOffset(singleSwipeViewportRef.current?.clientWidth ?? minimumSingleSwipeDistance);
        } else if (action === 'next') {
            setSingleSwipeOffset(-(singleSwipeViewportRef.current?.clientWidth ?? minimumSingleSwipeDistance));
        } else {
            setSingleSwipeOffset(0);
        }
        singleSwipeTransitionRef.current = window.setTimeout(() => {
            singleSwipeTransitionRef.current = null;
            finishSingleSwipeTransition();
        }, singleSwipeTransitionDuration + 100);
    };

    useEffect(() => () => {
        if (singleSwipeTransitionRef.current !== null) {
            window.clearTimeout(singleSwipeTransitionRef.current);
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

    const renderSingleCard = (occurrence: Occurrence) => {
        const dateTime = getGbifDateTime(occurrence);
        const locationDetail = getGbifLocationDetail(occurrence);
        const coordinates = getGbifCoordinates(occurrence);
        const user = occurrence.recordedBy?.trim() || occurrence.rightsHolder?.trim() || undefined;
        const license = occurrence.license?.trim() ? getRecordLicenseName(occurrence.license) : undefined;
        const datasetName = getDatasetFullName(occurrence, datasetNames);
        const media = parseOccurrenceMedia([occurrence]);
        const hasINatError = inatDetails?.key === occurrence.key && inatDetails.error;

        return (
            <div className={styles.single}>
                <div className={styles.singleDateHeader}>
                    {(dateTime.date || license) && (
                        <div className={styles.singleDateRow}>
                            {dateTime.date ? (
                                <span className={styles.dateValue}>
                                    <CalendarDays className={styles.inlineDateIcon} aria-hidden='true' />
                                    {dateTime.date}
                                </span>
                            ) : <span />}
                            {license ? (
                                <div className={styles.observerLicense}>
                                    <Copyright className={styles.observerLicenseIcon} aria-label='Copyright' />
                                    <span>{license}</span>
                                </div>
                            ) : <span />}
                        </div>
                    )}
                    {dateTime.time && (
                        <span className={styles.timeValue}>
                            <Clock3 className={styles.inlineTimeIcon} aria-hidden='true' />
                            {dateTime.time}
                        </span>
                    )}
                    {user && (
                        <div className={styles.observer} title='Observer'>
                            <User className={styles.observerIcon} aria-label='Observer' />
                            <span>{user}</span>
                        </div>
                    )}
                </div>
                {hasINatError && <p className={styles.note} role='status'>iNaturalist details unavailable; showing GBIF data.</p>}
                {media.length > 0 && (
                    <div className={styles.imageList} aria-label='Observation media'>
                        {media.map((item, index) => (
                            <button
                                key={item.id}
                                type='button'
                                className={styles.imageListButton}
                                aria-label={item.kind === 'audio'
                                    ? `Open audio ${index + 1} of ${media.length}`
                                    : `Open image ${index + 1} of ${media.length}`}
                                title={item.kind === 'audio'
                                    ? `Open audio ${index + 1} of ${media.length}`
                                    : `Open image ${index + 1} of ${media.length}`}
                                onClick={() => {
                                    setViewerImageIndex(index);
                                    setIsImageViewerOpen(true);
                                }}
                            >
                                <OccurrenceGridImage image={item} />
                            </button>
                        ))}
                    </div>
                )}
                <dl className={styles.metadata}>
                    {locationDetail && (
                        <div className={styles.metadataRow}>
                            <dt title='Locality'><MapPin className={styles.metadataIcon} aria-label='Locality' /></dt>
                            <dd>{locationDetail}</dd>
                        </div>
                    )}
                    {coordinates && (
                        <div className={styles.metadataRow}>
                            <dt title='GPS decimal degrees'><Globe className={`${styles.metadataIcon} ${styles.mutedMetadataIcon}`} aria-label='GPS decimal degrees' /></dt>
                            <dd className={styles.coordinates}>{coordinates}</dd>
                        </div>
                    )}
                    {datasetName && (
                        <div className={styles.metadataRow}>
                            <dt title='Dataset'><Tag className={styles.metadataIcon} aria-label='Dataset' /></dt>
                            <dd className={styles.datasetText}>{datasetName}</dd>
                        </div>
                    )}
                </dl>
            </div>
        );
    };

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
                <div className={styles.mediaFilterActions}>
                    <button
                        type='button'
                        className={`drawer-header-action ${styles.filterButton}`}
                        aria-label='Show only observations with audio'
                        aria-pressed={audioOnly}
                        title={audioOnly ? 'Show all observations' : 'Show only observations with audio'}
                        onClick={toggleAudioOnly}
                    >
                        <Volume2 size={18} aria-hidden='true' />
                    </button>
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
                </div>
            ) : selected ? (
                <div className={styles.detailNavigation} role='group' aria-label='Observation navigation'>
                    <button
                        type='button'
                        className={`drawer-header-action ${styles.detailNavigationButton}`}
                        aria-label='Previous observation'
                        title='Previous observation'
                        disabled={previousOccurrenceIndex === null}
                        onClick={() => previousOccurrenceIndex !== null && openOccurrenceAtIndex(previousOccurrenceIndex)}
                    >
                        <ChevronLeft size={18} aria-hidden='true' />
                    </button>
                    <button
                        type='button'
                        className={`drawer-header-action ${styles.detailNavigationButton}`}
                        aria-label='Next observation'
                        title='Next observation'
                        disabled={nextOccurrenceIndex === null}
                        onClick={() => nextOccurrenceIndex !== null && openOccurrenceAtIndex(nextOccurrenceIndex)}
                    >
                        <ChevronRight size={18} aria-hidden='true' />
                    </button>
                </div>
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
                    <div className={drawerStyles.empty}>{photosOnly
                            ? `No eligible observations with photos were found ${getOccurrenceScopeDescription(scope)}.`
                            : audioOnly
                                ? `No eligible observations with audio were found ${getOccurrenceScopeDescription(scope)}.`
                            : `No eligible records were found ${getOccurrenceScopeDescription(scope)}.`}</div>
                )}
                {selected && viewMode === 'single' && (
                    <div
                        ref={singleSwipeViewportRef}
                        className={styles.singleSwipeViewport}
                        onPointerDown={handleSinglePointerDown}
                        onPointerMove={handleSinglePointerMove}
                        onPointerUp={(event) => handleSinglePointerEnd(event, true)}
                        onPointerCancel={(event) => handleSinglePointerEnd(event, false)}
                    >
                        {[
                            ...(previousOccurrenceIndex !== null
                                ? [{ occurrence: occurrences[previousOccurrenceIndex], position: 'previous' as const }]
                                : []),
                            { occurrence: selected, position: 'current' as const },
                            ...(nextOccurrenceIndex !== null
                                ? [{ occurrence: occurrences[nextOccurrenceIndex], position: 'next' as const }]
                                : [])
                        ].map((slide) => {
                            const slideOffset = slide.position === 'previous'
                                ? '-100%'
                                : slide.position === 'next'
                                    ? '100%'
                                    : '0%';
                            return (
                                <div
                                    key={`${slide.position}-${slide.occurrence.key}`}
                                    className={`${styles.singleSwipeSlide} ${slide.position === 'current' ? styles.singleSwipeSlideCurrent : ''}`}
                                    style={{
                                        transform: `translateX(${slideOffset}) translateX(${singleSwipeOffset}px)`,
                                        transition: isSingleSwipeSettling
                                            ? `transform ${singleSwipeTransitionDuration}ms cubic-bezier(0.22, 1, 0.36, 1)`
                                            : 'none'
                                    }}
                                >
                                    {renderSingleCard(slide.occurrence)}
                                </div>
                            );
                        })}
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
                        estimateRowSize={(columnWidth) => Math.max(88, columnWidth) + 62}
                        getItemKey={(occurrence) => occurrence.key}
                        renderItem={(occurrence, index) => {
                            const image = parseOccurrenceImages([occurrence])[0];
                            const audio = parseOccurrenceAudios([occurrence])[0];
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
                            const gridMedia = audio ?? image;
                            return (
                                <article
                                    className={`${speciesStyles.card} ${styles.gridCard}`}
                                    role='button'
                                    tabIndex={0}
                                    aria-label={`View observation ${(index + 1).toLocaleString()} of ${countLabel}: ${names.displayName}`}
                                    onClick={() => openOccurrenceAtIndex(index, true)}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            openOccurrenceAtIndex(index, true);
                                        }
                                    }}
                                >
                                    {(observationDateTime.date || observationDateTime.time) && (
                                        <div className={styles.gridObservationMeta}>
                                            {observationDateTime.date && <span className={styles.gridObservationDate}>{observationDateTime.date}</span>}
                                            {observationDateTime.time && <span className={styles.gridObservationTime}>{observationDateTime.time}</span>}
                                        </div>
                                    )}
                                    <div className={styles.gridCardContent}>
                                        <OccurrenceGridImage
                                            key={gridMedia?.id ?? `missing-${occurrence.key}`}
                                            image={gridMedia}
                                        />
                                        <strong className={`${speciesStyles.cardTitle} ${styles.observationCommonName}`}>{names.scientificName === names.displayName ? <i>{names.displayName}</i> : names.displayName}</strong>
                                        <div className={`${speciesStyles.cardMeta} ${styles.gridCardMeta}`}>
                                            {names.scientificName && names.scientificName !== names.displayName && <div className={speciesStyles.cardScientificRow}><i className={`${speciesStyles.cardScientific} ${styles.observationScientificName}`}>{names.scientificName}</i></div>}
                                        </div>
                                    </div>
                                    <span className={styles.gridSource} title={source.title}>{source.label}</span>
                                </article>
                            );
                        }}
                    />
                )}
                {occurrences.length > 0 && (viewMode === 'grid' || error) && (
                    <div className={styles.more}>
                        {error && <span role='alert'>More records could not be loaded.</span>}
                        {error && hasMore && <button type='button' className='drawer-header-action' disabled={loading} onClick={() => void loadPage()}>Retry</button>}
                        {viewMode === 'grid' && hasMore && !error && <div ref={sentinelRef} role='status'>{loading ? 'Loading observations...' : ''}</div>}
                    </div>
                )}
            </div>
        </MapDrawer>
    );
}

type DateWindow = {
    start: string;
    end: string;
    count: number;
}

type OccurrencePageFetcher = (
    controller: AbortController,
    options: { eventDate?: string; limit: number; offset: number }
) => Promise<OccurrencePage>;

// GBIF ignores sort parameters, so occurrences are fetched in descending
// date windows and each window is sorted locally before appending. Existing
// entries are never re-sorted, keeping already-visible rows in place.
async function findNextLoadLeaf(
    controller: AbortController,
    plan: OccurrenceLoadPlan,
    fetchOccurrencePage: OccurrencePageFetcher
): Promise<DateWindow | null> {
    while (!controller.signal.aborted) {
        // Finish sub-windows queued by an earlier split before moving on to
        // older years, so no part of a split window is ever skipped.
        while (plan.pendingWindows.length > 0) {
            // Peek rather than shift: if probing or refining throws, the
            // window stays at the head of the queue so a retry resumes it.
            const next = plan.pendingWindows[0];
            if (!next) {
                break;
            }
            const count = await probeWindowCount(controller, fetchOccurrencePage, next.start, next.end);
            if (controller.signal.aborted) {
                return null;
            }
            if (count === 0) {
                plan.pendingWindows.shift();
                continue;
            }
            const pendingLengthBeforeRefine = plan.pendingWindows.length;
            const leaf = await refineWindow(controller, fetchOccurrencePage, plan, next.start, next.end, count);
            if (controller.signal.aborted) {
                return null;
            }
            plan.pendingWindows.shift();
            // refineWindow appended the window's older sub-windows at the
            // end of the queue; move them ahead of the older windows that
            // were already queued so newest-first order is preserved.
            const appended = plan.pendingWindows.splice(pendingLengthBeforeRefine - 1);
            plan.pendingWindows.unshift(...appended);
            if (leaf) {
                return leaf;
            }
        }
        const currentYear = new Date().getUTCFullYear();
        let foundCandidate = false;
        for (let year = currentYear + futureYearCount; year >= earliestYear; year -= 1) {
            const start = `${year}-01-01`;
            const end = `${year}-12-31`;
            const key = `${start},${end}`;
            if (plan.probedWindows.has(key)) {
                continue;
            }
            const count = await probeWindowCount(controller, fetchOccurrencePage, start, end);
            if (controller.signal.aborted) {
                return null;
            }
            if (count === 0) {
                continue;
            }
            foundCandidate = true;
            const leaf = await refineWindow(controller, fetchOccurrencePage, plan, start, end, count);
            if (controller.signal.aborted) {
                return null;
            }
            // Mark the year only once its probe and refinement completed; if
            // a request threw, a retry must be able to probe it again.
            plan.probedWindows.add(key);
            if (leaf) {
                return leaf;
            }
            break;
        }
        if (!foundCandidate) {
            return null;
        }
    }
    return null;
}

async function refineWindow(
    controller: AbortController,
    fetchOccurrencePage: OccurrencePageFetcher,
    plan: OccurrenceLoadPlan,
    start: string,
    end: string,
    count: number
): Promise<DateWindow | null> {
    if (count <= fetchBatchSize) {
        return { start, end, count };
    }
    const parts = splitWindow(start, end);
    if (parts === null) {
        return { start, end, count };
    }
    const first = parts[0];
    if (!first) {
        return null;
    }
    const firstCount = await probeWindowCount(controller, fetchOccurrencePage, first.start, first.end);
    if (controller.signal.aborted) {
        return null;
    }
    const leaf = firstCount === 0
        ? null
        : await refineWindow(controller, fetchOccurrencePage, plan, first.start, first.end, firstCount);
    // Queue the remaining (older) parts only after the newest part has been
    // fully resolved, so sub-windows queued by the recursion stay ahead of
    // them in the queue.
    plan.pendingWindows.push(...parts.slice(1));
    return leaf;
}

async function probeWindowCount(
    controller: AbortController,
    fetchOccurrencePage: OccurrencePageFetcher,
    start: string,
    end: string
): Promise<number> {
    const page = await fetchOccurrencePage(controller, { eventDate: `${start},${end}`, limit: 0, offset: 0 });
    return page.count ?? 0;
}

function splitWindow(start: string, end: string): DateWindow[] | null {
    const startParts = start.split('-').map(Number);
    const endParts = end.split('-').map(Number);
    if (startParts.length !== 3 || endParts.length !== 3) {
        return null;
    }
    const [startYear, startMonth, startDay] = startParts as [number, number, number];
    const [endYear, endMonth, endDay] = endParts as [number, number, number];
    if (startYear === endYear && startMonth === endMonth && startDay === endDay) {
        return null;
    }
    const parts: DateWindow[] = [];
    if (startYear === endYear && startMonth === endMonth) {
        for (let day = startDay; day <= endDay; day += 1) {
            const date = formatDate(startYear, startMonth, day);
            parts.push({ start: date, end: date, count: 0 });
        }
        return parts.reverse();
    }
    if (startYear === endYear && startMonth < endMonth) {
        parts.push({
            start: formatDate(startYear, startMonth, startDay),
            end: formatDate(startYear, startMonth, daysInMonth(startYear, startMonth)),
            count: 0
        });
        for (let month = startMonth + 1; month < endMonth; month += 1) {
            parts.push({
                start: formatDate(startYear, month, 1),
                end: formatDate(startYear, month, daysInMonth(startYear, month)),
                count: 0
            });
        }
        parts.push({
            start: formatDate(startYear, endMonth, 1),
            end: formatDate(startYear, endMonth, endDay),
            count: 0
        });
        return parts.reverse();
    }
    if (startYear < endYear) {
        parts.push({
            start,
            end: formatDate(startYear, 12, 31),
            count: 0
        });
        for (let year = startYear + 1; year < endYear; year += 1) {
            parts.push({
                start: formatDate(year, 1, 1),
                end: formatDate(year, 12, 31),
                count: 0
            });
        }
        parts.push({
            start: formatDate(endYear, 1, 1),
            end,
            count: 0
        });
        return parts.reverse();
    }
    return null;
}

function formatDate(year: number, month: number, day: number): string {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isUndatedOccurrence(occurrence: Occurrence): boolean {
    return !getGbifDateTime(occurrence).date;
}

function isEligibleForMedia(occurrence: Occurrence, photosOnly: boolean, audioOnly: boolean): boolean {
    return isEligibleGbifOccurrence(occurrence)
        && (!photosOnly || parseOccurrenceImages([occurrence]).length > 0)
        && (!audioOnly || parseOccurrenceAudios([occurrence]).length > 0);
}

async function fetchDateWindow(
    controller: AbortController,
    window: DateWindow,
    plan: OccurrenceLoadPlan,
    fetchOccurrencePage: OccurrencePageFetcher,
    photosOnly: boolean,
    audioOnly: boolean
): Promise<Occurrence[]> {
    const collected: Occurrence[] = [];
    // Buffer keys seen during this fetch so a failure part-way through does
    // not mark rows as seen that were never appended: the retry re-fetches the
    // window from offset 0 and the keys only merge into the plan on success.
    const fetchedKeys = new Set<number>();
    let offset = 0;
    while (!controller.signal.aborted && offset < maximumFetchOffset) {
        const page = await fetchOccurrencePage(controller, {
            eventDate: `${window.start},${window.end}`,
            limit: fetchBatchSize,
            offset
        });
        const results = page.results ?? [];
        if (controller.signal.aborted || results.length === 0) {
            break;
        }
        for (const occurrence of results) {
            if (!plan.seenKeys.has(occurrence.key) && !fetchedKeys.has(occurrence.key)) {
                fetchedKeys.add(occurrence.key);
                if (isEligibleForMedia(occurrence, photosOnly, audioOnly)) {
                    collected.push(occurrence);
                }
            }
        }
        offset += results.length;
        if (page.endOfRecords === true || offset >= (page.count ?? 0)) {
            break;
        }
    }
    if (controller.signal.aborted) {
        return [];
    }
    for (const key of fetchedKeys) {
        plan.seenKeys.add(key);
    }
    return collected.sort(compareOccurrencesNewestFirst);
}

async function loadUndatedOccurrences(
    controller: AbortController,
    plan: OccurrenceLoadPlan,
    fetchOccurrencePage: OccurrencePageFetcher,
    appendOccurrences: (occurrences: Occurrence[]) => void,
    onComplete: () => void,
    photosOnly: boolean,
    audioOnly: boolean
): Promise<number> {
    const collected: Occurrence[] = [];
    // Buffer keys seen during this scan so a failure part-way through does
    // not mark rows as seen that were never appended: the retry rescans from
    // offset 0 and the keys only merge into the plan on success.
    const scannedKeys = new Set<number>();
    let offset = 0;
    while (!controller.signal.aborted && offset < undatedScanLimit) {
        const page = await fetchOccurrencePage(controller, {
            limit: fetchBatchSize,
            offset
        });
        const results = page.results ?? [];
        if (controller.signal.aborted || results.length === 0) {
            break;
        }
        for (const occurrence of results) {
            if (!plan.seenKeys.has(occurrence.key) && !scannedKeys.has(occurrence.key)) {
                scannedKeys.add(occurrence.key);
                if (isUndatedOccurrence(occurrence)
                    && isEligibleForMedia(occurrence, photosOnly, audioOnly)) {
                    collected.push(occurrence);
                }
            }
        }
        offset += results.length;
        if (page.endOfRecords === true || offset >= (page.count ?? 0)) {
            break;
        }
    }
    if (controller.signal.aborted) {
        return 0;
    }
    for (const key of scannedKeys) {
        plan.seenKeys.add(key);
    }
    // Mark scanned only after the scan completed; if a request threw, the
    // catch in loadPage retries and the undated records must be rescanned.
    plan.undatedScanned = true;
    if (collected.length > 0) {
        appendOccurrences(collected);
        return collected.length;
    }
    onComplete();
    return 0;
}

function OccurrenceGridImage({ image }: Readonly<{ image: SpeciesImage | undefined }>) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const [usingFullUrl, setUsingFullUrl] = useState(false);

    if (image?.kind === 'audio') {
        return (
            <span className={`${styles.gridImageFrame} ${styles.gridAudioFrame}`} aria-label='Audio recording available'>
                <Volume2 className={styles.gridAudioIcon} aria-hidden='true' />
            </span>
        );
    }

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

function getDatasetFullName(occurrence: Occurrence, names: Record<string, string | null>): string {
    const key = occurrence.datasetKey?.trim();
    const name = occurrence.datasetName?.trim() || (key ? names[key] : undefined);
    if (name) {
        return name;
    }
    if (key) {
        return names[key] === null ? 'Source unavailable' : 'Loading source...';
    }
    return 'Source not provided';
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
    const dateTime = getGbifDateTime(occurrence);
    if (!dateTime.date) {
        return Number.NEGATIVE_INFINITY;
    }

    const date = dateTime.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!date) {
        return Number.NEGATIVE_INFINITY;
    }
    const time = dateTime.time?.match(/^(\d{2}):(\d{2})$/);
    return Date.UTC(
        Number(date[1]),
        Number(date[2]) - 1,
        Number(date[3]),
        Number(time?.[1] ?? 0),
        Number(time?.[2] ?? 0)
    );
}

function getGbifDateTime(occurrence: Occurrence): { date?: string; time?: string } {
    for (const source of [occurrence.eventDate?.trim(), occurrence.verbatimEventDate?.trim()]) {
        if (!source) {
            continue;
        }
        const separated = source.match(/^((?:\d{4}[/-]\d{1,2}[/-]\d{1,2})|(?:\d{1,2}[/-]\d{1,2}[/-]\d{4}))(?:(?:T|\s)+(.+))?$/);
        if (separated) {
            const date = normalizeGbifDate(separated[1]);
            if (date) {
                return {
                    date,
                    time: normalizeGbifTime(separated[2]) || normalizeGbifTime(occurrence.eventTime)
                };
            }
        }
        const date = normalizeGbifDate(source);
        if (date) {
            return {
                date,
                time: normalizeGbifTime(occurrence.eventTime)
            };
        }
    }
    return { time: normalizeGbifTime(occurrence.eventTime) };
}

function normalizeGbifTime(value: string | undefined): string | undefined {
    const trimmed = value?.trim();
    if (!trimmed) {
        return undefined;
    }
    const meridiem = trimmed.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)\s*$/i);
    if (meridiem) {
        let hours = Number(meridiem[1]);
        const minutes = Number(meridiem[2]);
        const period = meridiem[4].replace(/\./g, '').toLowerCase();
        if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 1 || hours > 12 || minutes < 0 || minutes > 59) {
            return undefined;
        }
        hours = hours % 12 + (period === 'pm' ? 12 : 0);
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    }
    const clock = trimmed.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/i);
    if (!clock) {
        return undefined;
    }
    const hours = Number(clock[1]);
    const minutes = Number(clock[2]);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
        return undefined;
    }
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function normalizeGbifDate(value: string): string | undefined {
    const trimmed = value.trim();
    const yearFirst = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s].*)?$/);
    if (yearFirst) {
        const year = Number(yearFirst[1]);
        const month = Number(yearFirst[2]);
        const day = Number(yearFirst[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
        return undefined;
    }
    const dayFirst = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T\s].*)?$/);
    if (dayFirst) {
        const day = Number(dayFirst[1]);
        const month = Number(dayFirst[2]);
        const year = Number(dayFirst[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    return undefined;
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
