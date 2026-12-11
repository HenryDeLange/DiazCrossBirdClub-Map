import { ArrowLeft, ExternalLink, Image } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MapDrawer } from '../../components/MapDrawer';
import drawerStyles from '../../components/MapDrawer.module.css';
import type { SelectedOccurrenceHex } from '../../layers/SpeciesOccurrenceLayer';
import { addGbifOccurrenceFilters, getGbifDatasetLabel, isEligibleGbifOccurrence } from './gbifOccurrenceFilters';
import { parseOccurrenceImages, type GbifOccurrence } from './gbifOccurrenceImages';
import { getOccurrenceNames, getOccurrenceTaxonKey, needsOccurrenceTaxonNames, type GbifOccurrenceNameFields, type GbifTaxonNames } from './gbifOccurrenceNames';
import { fetchGbifTaxonDetails } from './gbifTaxonDetails';
import { SpeciesImageGallery } from './SpeciesImageGallery';
import { SpeciesMetadataIndicators } from './SpeciesMetadataIndicators';
import speciesStyles from './SpeciesListControl.module.css';
import { throttledFetchWithRetry } from './throttledFetch';
import type { ActiveSpeciesLayer, SpeciesImage, SpeciesLayerSelection } from './types';
import { VirtualizedGrid } from './VirtualizedGrid';
import styles from './OccurrenceDrawer.module.css';

type Occurrence = GbifOccurrence & GbifOccurrenceNameFields & {
    key: number;
    eventDate?: string;
    recordedBy?: string;
    references?: string;
    occurrenceID?: string;
    datasetKey?: string;
    datasetName?: string;
    identificationVerificationStatus?: string;
    identificationQualifier?: string;
    coordinateUncertaintyInMeters?: number;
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
    hex: SelectedOccurrenceHex;
    species: SpeciesLayerSelection & { gbifTaxonKey: number };
    isOpen: boolean;
    onClose: () => void;
    height: number;
    onHeightChange: (height: number) => void;
    activeSpeciesLayer: ActiveSpeciesLayer | null;
    onShowSpeciesLayer: (selection: SpeciesLayerSelection) => void;
    onClearSpeciesLayer: () => void;
}

const pageSize = 50;
const maximumOffset = 100_000;

export function OccurrenceDrawer({ hex, species, isOpen, onClose, height, onHeightChange, activeSpeciesLayer, onShowSpeciesLayer, onClearSpeciesLayer }: Readonly<OccurrenceDrawerProps>) {
    const [occurrences, setOccurrences] = useState<Occurrence[]>([]);
    const [totalCount, setTotalCount] = useState<number | null>(null);
    const [rawOffset, setRawOffset] = useState(0);
    const [endOfRecords, setEndOfRecords] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [photosOnly, setPhotosOnly] = useState(false);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [viewMode, setViewMode] = useState<'single' | 'grid'>('grid');
    const [selectedImage, setSelectedImage] = useState<SpeciesImage | null>(null);
    const [inatDetails, setINatDetails] = useState<{ key: number; details: INatDetails | null; error: boolean } | null>(null);
    const [datasetNames, setDatasetNames] = useState<Record<string, string | null>>({});
    const [taxonNames, setTaxonNames] = useState<Record<number, GbifTaxonNames | null>>({});
    const requestRef = useRef<AbortController | null>(null);
    const datasetControllerRef = useRef<AbortController | null>(null);
    const requestedDatasetsRef = useRef(new Set<string>());
    const taxonControllerRef = useRef<AbortController | null>(null);
    const requestedTaxaRef = useRef(new Set<number>());
    const taxonQueueRef = useRef<number[]>([]);
    const taxonWorkersRef = useRef(0);
    const loadingRef = useRef(false);
    const rawOffsetRef = useRef(0);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const gridScrollTopRef = useRef(0);
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const currentIndex = Math.min(selectedIndex, Math.max(0, occurrences.length - 1));
    const selected = occurrences[currentIndex];
    const images = useMemo(() => selected ? parseOccurrenceImages([selected]) : [], [selected]);
    const imageCredits = (images.find((image) => image.id === selectedImage?.id) ?? images[0])?.credits;
    const handleSelectedImageChange = useCallback((image: SpeciesImage | null) => setSelectedImage(image), []);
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
                    geometry: hex.geometry,
                    limit: String(limit),
                    offset: String(offset)
                });
                addGbifOccurrenceFilters(params);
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
                    setOccurrences((current) => [...current, ...eligible]);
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
    }, [hex.geometry, isOpen, photosOnly, species.gbifTaxonKey]);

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
    const selectedNames = selected && getOccurrenceNames(
        selected,
        selectedTaxonKey === undefined ? undefined : taxonNames[selectedTaxonKey],
        species,
        { scientificName: details?.taxon?.name, commonName: details?.taxon?.preferred_common_name }
    );
    const selectedSource = selected && getDatasetSource(selected, datasetNames);
    const countLabel = totalCount === null ? '' : `${totalCount.toLocaleString()} ${totalCount === 1 ? 'record' : 'records'}`;
    const failedTaxonKeys = new Set(occurrences.flatMap((occurrence) => {
        const key = getOccurrenceTaxonKey(occurrence);
        return key !== undefined && taxonNames[key] === null ? [key] : [];
    }));

    const retryTaxonNames = () => {
        for (const key of failedTaxonKeys) {
            requestedTaxaRef.current.delete(key);
        }
        setTaxonNames((current) => {
            const next = { ...current };
            for (const key of failedTaxonKeys) {
                delete next[key];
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
        setPhotosOnly((current) => !current);
    };

    return (
        <MapDrawer
            isOpen={isOpen}
            onClose={onClose}
            title={viewMode === 'single' && selected ? (
                <div className={styles.detailTitle}>
                    <button type='button' className='drawer-header-action' aria-label='Back to observation grid' title='Back to observation grid' onClick={() => setViewMode('grid')}><ArrowLeft size={18} aria-hidden='true' /></button>
                    <span>{selectedNames?.displayName}</span>
                </div>
            ) : <div className={speciesStyles.drawerTitle}>GBIF Observations {totalCount !== null && <span className={speciesStyles.speciesCount} title='GBIF total before client-side exclusions'>{countLabel}</span>}</div>}
            topbarAction={selected && viewMode === 'single' ? (
                <a href={`https://www.gbif.org/occurrence/${selected.key}`} target='_blank' rel='noreferrer' aria-label='Open GBIF record' title='Open GBIF record'><ExternalLink size={18} aria-hidden='true' /></a>
            ) : undefined}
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
                {failedTaxonKeys.size > 0 && (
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
                    <div className={drawerStyles.empty}>{limited ? 'No eligible records were found within the first 100,000 GBIF records.' : photosOnly ? 'No eligible observations with photos were found for this hexagon.' : 'No eligible records were found for this hexagon.'}</div>
                )}
                {selected && viewMode === 'single' && (
                    <div className={styles.single}>
                        <div className={styles.singlePhoto}>
                            <SpeciesImageGallery
                                key={selected.key}
                                imageAlt={selectedNames?.displayName ?? 'Observation'}
                                images={images}
                                species={species}
                                activeSpeciesLayer={activeSpeciesLayer}
                                onShowSpeciesLayer={onShowSpeciesLayer}
                                onClearSpeciesLayer={onClearSpeciesLayer}
                                onSelectedImageChange={handleSelectedImageChange}
                            />
                        </div>
                        <div className={styles.details}>
                            {selectedNames?.scientificName && selectedNames.scientificName !== selectedNames.displayName && <p className={styles.scientific}><i>{selectedNames.scientificName}</i></p>}
                            <dl className={styles.metadata}>
                                {selected.eventDate && <div><dt>Observed</dt><dd>{selected.eventDate.split('T')[0]}</dd></div>}
                                {selected.recordedBy && <div><dt>Observer</dt><dd>{selected.recordedBy}</dd></div>}
                                <div><dt>Source</dt><dd title={selectedSource?.title}>{selectedSource?.label}</dd></div>
                                {selected.verbatimLocality && <div><dt>Verbatim locality</dt><dd>{selected.verbatimLocality}</dd></div>}
                                {selected.locality && selected.locality !== selected.verbatimLocality && <div><dt>Locality</dt><dd>{selected.locality}</dd></div>}
                                {selected.municipality && <div><dt>Municipality</dt><dd>{selected.municipality}</dd></div>}
                                {selected.county && <div><dt>County</dt><dd>{selected.county}</dd></div>}
                                {selected.stateProvince && <div><dt>Province</dt><dd>{selected.stateProvince}</dd></div>}
                                {selected.country && <div><dt>Country</dt><dd>{selected.country}</dd></div>}
                                {typeof selected.coordinateUncertaintyInMeters === 'number' && <div><dt>Location uncertainty</dt><dd>{selected.coordinateUncertaintyInMeters.toLocaleString()} m</dd></div>}
                                <div><dt>Quality</dt><dd>{getQuality(selected, details)}</dd></div>
                                {selected.identificationQualifier && <div><dt>Identification</dt><dd>{selected.identificationQualifier}</dd></div>}
                                {selected.rightsHolder && <div><dt>Record rights holder</dt><dd>{selected.rightsHolder}</dd></div>}
                                {selected.rights && <div><dt>Record rights</dt><dd>{selected.rights}</dd></div>}
                                {selected.license && <div><dt>Record license</dt><dd>{selected.license}</dd></div>}
                                {imageCredits?.creator && <div><dt>Photo creator</dt><dd>{imageCredits.creator}</dd></div>}
                                {imageCredits?.rightsHolder && <div><dt>Photo rights holder</dt><dd>{imageCredits.rightsHolder}</dd></div>}
                                {imageCredits?.license && <div><dt>Photo license</dt><dd>{imageCredits.license}</dd></div>}
                            </dl>
                            {inatDetails?.key === selected.key && inatDetails.error && <p className={styles.note} role='status'>iNaturalist details unavailable; showing GBIF data.</p>}
                        </div>
                    </div>
                )}
                {occurrences.length > 0 && viewMode === 'grid' && (
                    <VirtualizedGrid
                        items={occurrences}
                        scrollElementRef={scrollRef}
                        layout='species'
                        className={speciesStyles.grid}
                        rowClassName={speciesStyles.virtualGridRow}
                        minItemWidth={192}
                        gap={16}
                        estimateRowSize={270}
                        getItemKey={(occurrence) => occurrence.key}
                        renderItem={(occurrence, index) => {
                            const image = parseOccurrenceImages([occurrence])[0];
                            const taxonKey = getOccurrenceTaxonKey(occurrence);
                            const names = getOccurrenceNames(occurrence, taxonKey === undefined ? undefined : taxonNames[taxonKey], species);
                            const source = getDatasetSource(occurrence, datasetNames);
                            const recordAttribution = getRecordAttribution(occurrence);
                            return (
                                <article className={`${speciesStyles.card} ${styles.gridCard}`}>
                                    <button
                                        type='button'
                                        className={styles.gridCardContent}
                                        aria-label={`View observation ${(index + 1).toLocaleString()} of ${countLabel}: ${names.displayName}`}
                                        onClick={() => { gridScrollTopRef.current = scrollRef.current?.scrollTop ?? 0; setSelectedIndex(index); setViewMode('single'); scrollRef.current?.scrollTo(0, 0); }}
                                    >
                                        {image ? <img src={image.thumbnailUrl} alt='' loading='lazy' decoding='async' onError={(event) => {
                                            if (event.currentTarget.src !== image.fullUrl) {
                                                event.currentTarget.src = image.fullUrl;
                                            } else {
                                                event.currentTarget.alt = 'Image unavailable';
                                            }
                                        }} /> : <span className={styles.placeholder}>No image available</span>}
                                        <strong className={speciesStyles.cardTitle}>{names.scientificName === names.displayName ? <i>{names.displayName}</i> : names.displayName}</strong>
                                        <div className={`${speciesStyles.cardMeta} ${styles.gridCardMeta}`}>
                                            {names.scientificName && names.scientificName !== names.displayName && <div className={speciesStyles.cardScientificRow}><i className={speciesStyles.cardScientific}>{names.scientificName}</i></div>}
                                            <span className={styles.gridSource} title={source.title}>{source.label}</span>
                                        </div>
                                    </button>
                                    {recordAttribution && (
                                        <div className={styles.cardActions}>
                                            <SpeciesMetadataIndicators
                                                attribution={recordAttribution}
                                                ariaLabel='Show record copyright information'
                                                containedInCard
                                                compactTrigger
                                            />
                                        </div>
                                    )}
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

function getRecordAttribution(occurrence: Occurrence): string | undefined {
    const licence = occurrence.license?.trim();
    const rightsHolder = occurrence.rightsHolder?.trim();
    const recordedBy = occurrence.recordedBy?.trim();
    const licenseName = licence ? getRecordLicenseName(licence) : undefined;
    const people: string[] = [];
    const seenPeople = new Set<string>();
    for (const person of [rightsHolder, recordedBy]) {
        const normalized = person?.trim();
        if (!normalized) {
            continue;
        }
        const key = normalized.toLowerCase();
        if (!seenPeople.has(key)) {
            seenPeople.add(key);
            people.push(normalized);
        }
    }
    if (people.length === 0) {
        return licenseName;
    }
    if (!licenseName) {
        return people.join('\n');
    }
    const fields = people.map((person) => `${person} (${licenseName})`);
    if (fields.length === 0) {
        return undefined;
    }
    return fields.join('\n');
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

function getQuality(occurrence: Occurrence, details: INatDetails | null): string {
    const quality = details?.quality_grade || occurrence.qualityGrade || occurrence.quality_grade;
    if (quality) {
        return `${formatValue(quality)} grade`;
    }
    if (occurrence.identificationVerificationStatus) {
        return occurrence.identificationVerificationStatus;
    }
    return /iNaturalist research-grade observations/i.test(occurrence.datasetName ?? '')
        ? 'iNaturalist research-grade dataset'
        : 'Not provided';
}

function formatValue(value: string): string {
    return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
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
