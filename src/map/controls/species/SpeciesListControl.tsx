import { Bird, Book, BookA, ExternalLink, Printer, SearchSparkles } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMap } from 'react-leaflet';
import { useDebounceValue } from 'usehooks-ts';
import gbifLogo from '../../../assets/gbif/gbif-mark-green-logo.svg';
import inatLogo from '../../../assets/inat/inat-logo.png';
import { CopyToClipboardButton } from '../../../calculations/components/CopyToClipboardButton';
import { DrawerSearchField } from '../../components/DrawerSearchField';
import { MapControlButton } from '../../components/MapControlButton';
import { MapDrawer } from '../../components/MapDrawer';
import drawerStyles from '../../components/MapDrawer.module.css';
import { safeGetItem, safeSetItem } from '../../safeStorage';
import { GBIFSpeciesCard } from './GBIFSpeciesCard';
import { getINatCommonName } from './commonNames';
import { getBufferedMapBounds, getMapVisibleRadiusKm } from './iNatObservationUrl';
import { INatSpeciesCard } from './INatSpeciesCard';
import { matchesPartialNameSearch } from './partialNameSearch';
import styles from './SpeciesListControl.module.css';
import { VirtualizedGrid } from './VirtualizedGrid';
import type { CommonNameLanguage, GbifSpecies, SpeciesLayerSelection, SpeciesListControlProps } from './types';
import { useGbifSpeciesChecklist } from './useGbifSpeciesChecklist';
import { useExpandedSpeciesSearch, type ExpandedSpeciesSearchScope } from './useExpandedSpeciesSearch';
import { useSpeciesObservations } from './useSpeciesObservations';
import type { SelectedOccurrenceScope } from '../../layers/SpeciesOccurrenceLayer';

const speciesGridSourceStorageKey = 'speciesGridSource';
const expandedRadiusStepsKm = [100, 250, 500, 1000, 2500] as const;
const globalSearchScope = { kind: 'global' } satisfies ExpandedSpeciesSearchScope;

function getStoredSpeciesGridSource(): 'inat' | 'gbif' {
    if (typeof window === 'undefined') {
        return 'inat';
    }
    return safeGetItem(speciesGridSourceStorageKey) === 'gbif' ? 'gbif' : 'inat';
}

export function SpeciesListControl({ drawerHeight, onDrawerHeightChange, isOpen, onToggle, onClose, onBack, locationName, initialSearchQuery, onSearchChanged, onShowSpeciesLayer, onOpenObservations, activeSpeciesLayer, onClearSpeciesLayer }: Readonly<SpeciesListControlProps>) {
    const map = useMap();
    const gbifMediaBounds = getBufferedMapBounds(map);
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const [source, setSource] = useState<'inat' | 'gbif'>(getStoredSpeciesGridSource);
    const [commonNameLanguage, setCommonNameLanguage] = useState<CommonNameLanguage>('en');
    const [searchInput, setSearchInput] = useState(initialSearchQuery ?? '');
    const [debouncedSearchInput] = useDebounceValue(searchInput, 300);
    const [isPrintViewOpen, setIsPrintViewOpen] = useState(false);
    const [expandedSearch, setExpandedSearch] = useState<{ query: string; source: 'inat' | 'gbif'; scope: ExpandedSpeciesSearchScope } | null>(null);
    const [mapCenter, setMapCenter] = useState(() => {
        const center = map.getCenter();
        return { latitude: center.lat, longitude: center.lng };
    });
    const [visibleMapRadiusKm, setVisibleMapRadiusKm] = useState(() => getMapVisibleRadiusKm(map));
    const normalizedSearch = debouncedSearchInput.trim().toLowerCase();
    const isExpandedSearch = expandedSearch?.query === normalizedSearch
        && expandedSearch.source === source;
    const inat = useSpeciesObservations(map, isOpen && source === 'inat' && !isExpandedSearch, commonNameLanguage);
    const gbif = useGbifSpeciesChecklist(map, isOpen && source === 'gbif' && !isExpandedSearch);
    const isINat = source === 'inat';
    const inatData = inat.data;
    const gbifData = gbif.data;
    const currentCount = isINat ? inatData?.results.length : gbifData?.length;
    const loading = isINat ? inat.loading : gbif.loading;
    const error = isINat ? inat.error : gbif.error;
    const title = isINat ? 'iNaturalist Species' : 'GBIF Species';
    const mobileTitle = isINat ? 'iNaturalist' : 'GBIF';
    const checklistTitle = isINat ? 'iNaturalist Species Checklist' : 'GBIF Checklist';
    const currentCommonNameLanguage = commonNameLanguage === 'af' ? 'Afrikaans' : 'English';
    const nextCommonNameLanguage = commonNameLanguage === 'af' ? 'English' : 'Afrikaans';
    const commonNameLanguageLabel = `${currentCommonNameLanguage} common names. Switch to ${nextCommonNameLanguage}.`;
    const handleSearchChange = (value: string) => {
        setSearchInput(value);
        setExpandedSearch(null);
        onSearchChanged(value);
    };
    const openObservations = (selection: SpeciesLayerSelection) => {
        let scope: SelectedOccurrenceScope;
        if (isExpandedSearch && expandedSearch?.scope.kind === 'radius') {
            scope = expandedSearch.scope;
        } else if (isExpandedSearch && expandedSearch?.scope.kind === 'global') {
            scope = { kind: 'global' };
        } else {
            const bounds = map.getBounds();
            const geometry = `POLYGON((${bounds.getWest()} ${bounds.getSouth()},${bounds.getEast()} ${bounds.getSouth()},${bounds.getEast()} ${bounds.getNorth()},${bounds.getWest()} ${bounds.getNorth()},${bounds.getWest()} ${bounds.getSouth()}))`;
            scope = { kind: 'bounds', geometry };
        }
        onOpenObservations(selection, scope, isINat ? 'inat' : 'gbif');
    };

    const expandedResults = useExpandedSpeciesSearch(
        source,
        normalizedSearch,
        commonNameLanguage,
        isOpen && isExpandedSearch,
        isExpandedSearch ? expandedSearch?.scope ?? globalSearchScope : globalSearchScope
    );

    useEffect(() => {
        const updateMapSearchArea = () => {
            const center = map.getCenter();
            setMapCenter({ latitude: center.lat, longitude: center.lng });
            setVisibleMapRadiusKm(getMapVisibleRadiusKm(map));
        };
        updateMapSearchArea();
        map.on('moveend', updateMapSearchArea);
        map.on('zoomend', updateMapSearchArea);
        return () => {
            map.off('moveend', updateMapSearchArea);
            map.off('zoomend', updateMapSearchArea);
        };
    }, [map]);

    const activeRadiusKm = isExpandedSearch && expandedSearch?.scope.kind === 'radius'
        ? expandedSearch.scope.radiusKm
        : null;
    const nextRadiusStepKm = useMemo(() => {
        if (isExpandedSearch && expandedSearch?.scope.kind === 'global') {
            return null;
        }
        const minimumRadiusKm = Math.max(visibleMapRadiusKm, activeRadiusKm ?? 0);
        return expandedRadiusStepsKm.find((radiusKm) => radiusKm > minimumRadiusKm) ?? null;
    }, [activeRadiusKm, expandedSearch, isExpandedSearch, visibleMapRadiusKm]);

    const startExpandedRadiusSearch = (radiusKm: number) => {
        const searchCenter = isExpandedSearch && expandedSearch?.scope.kind === 'radius'
            ? {
                latitude: expandedSearch.scope.latitude,
                longitude: expandedSearch.scope.longitude
            }
            : mapCenter;
        setExpandedSearch({
            query: normalizedSearch,
            source,
            scope: {
                kind: 'radius',
                latitude: searchCenter.latitude,
                longitude: searchCenter.longitude,
                radiusKm
            }
        });
    };
    const startGlobalSearch = () => {
        setExpandedSearch({
            query: normalizedSearch,
            source,
            scope: globalSearchScope
        });
    };
    const startNextExpandedSearch = () => {
        if (nextRadiusStepKm !== null) {
            startExpandedRadiusSearch(nextRadiusStepKm);
            return;
        }
        startGlobalSearch();
    };
    const isGlobalExpandedSearch = isExpandedSearch
        && expandedSearch?.scope.kind === 'global';
    const expandSearchActionLabel = isGlobalExpandedSearch
        ? 'Global species search is already active'
        : nextRadiusStepKm !== null
            ? `Search within ${formatSearchRadiusKm(nextRadiusStepKm)}`
            : 'Search globally';

    useLayoutEffect(() => {
        scrollContainerRef.current?.scrollTo(0, 0);
    }, [normalizedSearch]);

    const filteredINatResults = useMemo(() => {
        if (!inatData) {
            return [];
        }

        if (!normalizedSearch) {
            return inatData.results;
        }

        return inatData.results.filter((speciesCount) => {
            const commonNames = [
                getINatCommonName(speciesCount.taxon, commonNameLanguage),
                speciesCount.taxon.english_common_name,
                speciesCount.taxon.preferred_common_name
            ].filter((commonName): commonName is string => Boolean(commonName));
            return matchesPartialNameSearch([...commonNames, speciesCount.taxon.name], normalizedSearch);
        });
    }, [commonNameLanguage, inatData, normalizedSearch]);

    const filteredGbifResults = useMemo(() => {
        if (!gbifData) {
            return [];
        }

        if (!normalizedSearch) {
            return gbifData;
        }

        return gbifData.filter((species) => {
            if (!species.commonName || !species.scientificName) {
                return false;
            }

            return matchesPartialNameSearch(
                [species.commonName, species.scientificName, String(species.speciesKey)],
                normalizedSearch
            );
        });
    }, [gbifData, normalizedSearch]);
    const displayedINatResults = isExpandedSearch
        ? expandedResults.inatResults.filter((speciesCount) => matchesPartialNameSearch([
            getINatCommonName(speciesCount.taxon, commonNameLanguage),
            speciesCount.taxon.english_common_name,
            speciesCount.taxon.preferred_common_name,
            speciesCount.taxon.matched_term,
            speciesCount.taxon.name
        ], normalizedSearch))
        : filteredINatResults;
    const displayedGbifResults = isExpandedSearch
        ? expandedResults.gbifResults.filter((species) => matchesPartialNameSearch([
            species.commonName,
            species.scientificName,
            String(species.speciesKey)
        ], normalizedSearch))
        : filteredGbifResults;
    const displayedCount = isINat ? displayedINatResults.length : displayedGbifResults.length;
    const titleCount = isExpandedSearch ? displayedCount : currentCount;
    const resultLoading = isExpandedSearch ? expandedResults.loading : loading;
    const resultError = isExpandedSearch ? expandedResults.error : error;

    const printableSpecies = useMemo(() => (isINat
        ? (inatData?.results ?? []).map((species) => ({
            commonName: getINatCommonName(species.taxon, commonNameLanguage),
            scientificName: species.taxon.name
        }))
        : (gbifData ?? []).map((species) => ({
            commonName: species.commonName || `GBIF taxon ${species.speciesKey}`,
            scientificName: species.scientificName || `Taxon ${species.speciesKey}`
        }))).sort((first, second) => first.commonName.localeCompare(second.commonName)), [commonNameLanguage, gbifData, inatData, isINat]);
    const checklistNamesPending = !isExpandedSearch && (isINat ? inat.localizedNamesLoading : gbif.namesLoading);
    const checklistNamesError = !isExpandedSearch && (isINat
        ? commonNameLanguage === 'af' && inat.localizedNamesError
        : gbif.namesError);
    const hasChecklistData = !isExpandedSearch
        && !loading
        && !error
        && !checklistNamesPending
        && printableSpecies.length > 0
        && (isINat || gbif.namesReady);
    const copyLabel = checklistNamesPending
        ? isINat
            ? 'Loading Afrikaans species names'
            : `Loading GBIF species names (${gbif.namesProgress.completed.toLocaleString()}/${gbif.namesProgress.total.toLocaleString()})`
        : checklistNamesError
            ? isINat ? 'Afrikaans names could not all be loaded' : 'GBIF names could not all be loaded'
            : 'Copy species checklist';
    const printLabel = checklistNamesPending
        ? isINat
            ? 'Loading Afrikaans species names'
            : `Loading GBIF species names (${gbif.namesProgress.completed.toLocaleString()}/${gbif.namesProgress.total.toLocaleString()})`
        : checklistNamesError
            ? isINat ? 'Afrikaans names could not all be loaded' : 'GBIF names could not all be loaded'
            : 'Print species checklist';
    const checklistText = useMemo(() => hasChecklistData
        ? [
            checklistTitle,
            `${printableSpecies.length.toLocaleString()} birds`,
            '',
            ...printableSpecies.map((species) => `${species.commonName} (${species.scientificName})`)
        ].join('\n')
        : null, [checklistTitle, hasChecklistData, printableSpecies]);

    useEffect(() => {
        if (!isPrintViewOpen) {
            return;
        }

        const handleAfterPrint = () => setIsPrintViewOpen(false);
        window.addEventListener('afterprint', handleAfterPrint);
        let printFrame: number | undefined;
        const renderFrame = window.requestAnimationFrame(() => {
            printFrame = window.requestAnimationFrame(() => window.print());
        });
        return () => {
            window.cancelAnimationFrame(renderFrame);
            if (printFrame !== undefined) {
                window.cancelAnimationFrame(printFrame);
            }
            window.removeEventListener('afterprint', handleAfterPrint);
        };
    }, [isPrintViewOpen]);

    useEffect(() => {
        safeSetItem(speciesGridSourceStorageKey, source);
    }, [source]);

    return (
        <>
            <MapControlButton
                groupClassName='inatGroup'
                onClick={() => {
                    if (!isOpen) {
                        inat.reset();
                    }
                    onToggle();
                }}
                title='Species List'
            >
                <Bird aria-hidden='true' />
            </MapControlButton>
            <MapDrawer
                isOpen={isOpen}
                onClose={onClose}
                onBack={onBack}
                backLabel={locationName}
                title={(
                    <div className={styles.drawerTitle}>
                        <span className={styles.desktopTitle}>{title}</span>
                        <span className={styles.mobileTitle}>{mobileTitle}</span>
                        {titleCount !== undefined && (
                            <span
                                className={styles.speciesCount}
                                aria-label={`${titleCount.toLocaleString()} ${isExpandedSearch ? (titleCount === 1 ? 'taxon' : 'taxa') : (titleCount === 1 ? 'bird' : 'birds')}`}
                            >
                                {titleCount.toLocaleString()}
                                <span className={styles.countUnit}>{isExpandedSearch ? (titleCount === 1 ? ' taxon' : ' taxa') : (titleCount === 1 ? ' bird' : ' birds')}</span>
                            </span>
                        )}
                    </div>
                )}
                topbarAction={isINat && (
                    <a
                        href={inat.inatUrl}
                        target='_blank'
                        rel='noreferrer'
                        title='View on iNaturalist'
                        aria-label='View on iNaturalist'
                    >
                        <ExternalLink size={18} aria-hidden='true' />
                    </a>
                )}
                headerAction={(
                    <div className={styles.headerActions}>
                        {isINat ? (
                            <button
                                type='button'
                                className={`drawer-header-action ${styles.languageButton}`}
                                onClick={() => setCommonNameLanguage((language) => language === 'en' ? 'af' : 'en')}
                                aria-label={commonNameLanguageLabel}
                                title={commonNameLanguageLabel}
                            >
                                {commonNameLanguage === 'af'
                                    ? <BookA size={17} aria-hidden='true' />
                                    : <Book size={17} aria-hidden='true' />}
                            </button>
                        ) : (
                            <span
                                className={`drawer-header-action ${styles.headerActionPlaceholder}`}
                                aria-hidden='true'
                            />
                        )}
                        <button
                            type='button'
                            className={`drawer-header-action ${styles.expandSearchButton}`}
                            onClick={startNextExpandedSearch}
                            disabled={isGlobalExpandedSearch || resultLoading}
                            title={expandSearchActionLabel}
                            aria-label={expandSearchActionLabel}
                        >
                            <SearchSparkles size={17} aria-hidden='true' />
                        </button>
                        <CopyToClipboardButton
                            text={checklistText}
                            enabled={hasChecklistData}
                            className={`drawer-header-action ${styles.copyButton}`}
                            copyLabel={copyLabel}
                            copiedLabel='Species checklist copied'
                            failedLabel='Could not copy species checklist'
                        />
                        <button
                            type='button'
                            className={`drawer-header-action ${styles.printButton}`}
                            onClick={() => setIsPrintViewOpen(true)}
                            disabled={!hasChecklistData}
                            title={printLabel}
                            aria-label={printLabel}
                        >
                            <Printer size={17} aria-hidden='true' />
                        </button>
                    </div>
                )}
                height={drawerHeight}
                onHeightChange={onDrawerHeightChange}
                openingDelay={200}
                showMapBoundsCue
            >
                <div className={styles.toolbar}>
                    <div className={styles.sourceSearchRow}>
                        <div className={styles.searchField}>
                            <DrawerSearchField
                                ariaLabel='Search species by common or scientific name'
                                onChange={handleSearchChange}
                                placeholder='common / scientific name'
                                value={searchInput}
                                variant='panel'
                            />
                        </div>
                        <div className={styles.sourceToggle} role='group' aria-label='Species data source'>
                            <button
                                type='button'
                                className={styles.sourceButton}
                                aria-label='iNaturalist species'
                                aria-pressed={isINat}
                                onClick={() => { setExpandedSearch(null); setSource('inat'); }}
                                title='iNaturalist'
                            >
                                <img src={inatLogo} alt='' aria-hidden='true' />
                            </button>
                            <button
                                type='button'
                                className={styles.sourceButton}
                                aria-label='GBIF species'
                                aria-pressed={!isINat}
                                onClick={() => { setExpandedSearch(null); setSource('gbif'); }}
                                title='GBIF'
                            >
                                <img src={gbifLogo} alt='' aria-hidden='true' />
                            </button>
                        </div>
                    </div>
                </div>
                <div className={`${drawerStyles.content} ${styles.speciesContent}`} ref={scrollContainerRef} data-species-scroll-root>
                    {checklistNamesPending && (
                        <div className={styles.nameLoadStatus} role='status'>
                            {isINat
                                ? 'Loading Afrikaans species names. Copy and print will be available when complete.'
                                : `Loading GBIF species names (${gbif.namesProgress.completed.toLocaleString()} of ${gbif.namesProgress.total.toLocaleString()}). Copy and print will be available when complete.`}
                        </div>
                    )}
                    {checklistNamesError && (
                        <div className={styles.nameLoadError} role='alert'>
                            {isINat
                                ? 'Some Afrikaans names could not be loaded. Regional or English names are shown.'
                                : 'Some GBIF species names could not be loaded.'}
                            <button
                                type='button'
                                className='drawer-header-action'
                                onClick={isINat ? inat.retryLocalizedNames : gbif.retryMissingNames}
                                disabled={checklistNamesPending}
                            >
                                Retry names
                            </button>
                        </div>
                    )}
                    {resultLoading && !resultError && (
                        <div className={drawerStyles.empty}>
                            {isExpandedSearch
                                ? expandedSearch?.scope.kind === 'radius'
                                    ? `Searching within ${formatSearchRadiusKm(expandedSearch.scope.radiusKm)}...`
                                    : 'Searching globally...'
                                : isINat
                                    ? 'Loading species...'
                                    : 'Loading GBIF checklist...'}
                        </div>
                    )}
                    {resultError && !isExpandedSearch && (
                        <div className={drawerStyles.empty}>{isINat ? 'Bird observations could not be loaded right now.' : 'The GBIF checklist could not be loaded right now.'}</div>
                    )}
                    {!resultLoading && !resultError && !isExpandedSearch && (isINat ? inatData : gbifData) && (isINat ? filteredINatResults.length : filteredGbifResults.length) === 0 && (
                        <div className={styles.searchEmpty}>
                            <span>{currentCount === 0
                                ? 'No bird species were found in the visible map area.'
                                : 'No species match your search in the visible map area.'}</span>
                            {normalizedSearch && (
                                <button
                                    type='button'
                                    className={styles.globalSearchPrompt}
                                    onClick={startNextExpandedSearch}
                                >
                                    <SearchSparkles aria-hidden='true' />
                                    <span>{nextRadiusStepKm !== null
                                        ? `Search within ${formatSearchRadiusKm(nextRadiusStepKm)}`
                                        : 'Search globally'}</span>
                                </button>
                            )}
                        </div>
                    )}
                    {isExpandedSearch && !resultLoading && resultError && (
                        <div className={styles.searchEmpty} role='alert'>
                            <span>
                                {expandedSearch?.scope.kind === 'radius'
                                    ? `The species search within ${formatSearchRadiusKm(expandedSearch.scope.radiusKm)} could not be completed.`
                                    : 'The global species search could not be completed.'}
                            </span>
                            <div className={styles.globalSearchActions}>
                                <button type='button' className={styles.globalSearchButton} onClick={expandedResults.retry}>
                                    {expandedSearch?.scope.kind === 'radius' ? 'Retry radius search' : 'Retry global search'}
                                </button>
                            </div>
                        </div>
                    )}
                    {isExpandedSearch && !resultLoading && !resultError && displayedCount === 0 && (
                        <div className={styles.searchEmpty}>
                            {expandedSearch?.scope.kind === 'radius'
                                ? (
                                    <>
                                        <span>No taxa match this search within {formatSearchRadiusKm(expandedSearch.scope.radiusKm)}.</span>
                                        <button
                                            type='button'
                                            className={styles.globalSearchPrompt}
                                            onClick={startNextExpandedSearch}
                                        >
                                            <SearchSparkles aria-hidden='true' />
                                            <span>{nextRadiusStepKm !== null
                                                ? `Search within ${formatSearchRadiusKm(nextRadiusStepKm)}`
                                                : 'Search globally'}</span>
                                        </button>
                                    </>
                                )
                                : <span>No taxa match this search globally either.</span>}
                        </div>
                    )}
                    {isExpandedSearch && !resultLoading && !resultError && displayedCount > 0 && (
                        <div className={styles.expandedSearchStatus}>
                            <SearchSparkles aria-hidden='true' />
                            <span>
                                {expandedSearch?.scope.kind === 'radius'
                                    ? `Results within ${formatSearchRadiusKm(expandedSearch.scope.radiusKm)} of the map center`
                                    : 'Global results'}
                            </span>
                        </div>
                    )}
                    {!resultLoading && !resultError && displayedCount > 0 && (
                        isINat
                            ? (
                                <VirtualizedGrid
                                    items={displayedINatResults}
                                    scrollElementRef={scrollContainerRef}
                                    layout='species'
                                    className={styles.grid}
                                    rowClassName={styles.virtualGridRow}
                                    minItemWidth={192}
                                    gap={16}
                                    estimateRowSize={(columnWidth) => Math.max(160, columnWidth) + 86}
                                    getItemKey={(speciesCount, index) => `${speciesCount.taxon.id ?? index}_${speciesCount.taxon.name}`}
                                    renderItem={(speciesCount) => (
                                    <INatSpeciesCard
                                        speciesCount={speciesCount}
                                        commonName={getINatCommonName(speciesCount.taxon, commonNameLanguage)}
                                        onShowSpeciesLayer={onShowSpeciesLayer}
                                        onOpenObservations={(selection) => openObservations(selection)}
                                        activeSpeciesLayer={activeSpeciesLayer}
                                        onClearSpeciesLayer={onClearSpeciesLayer}
                                    />
                                    )}
                                />
                            )
                            : (
                                <VirtualizedGrid
                                    items={displayedGbifResults}
                                    scrollElementRef={scrollContainerRef}
                                    layout='species'
                                    className={styles.grid}
                                    rowClassName={styles.virtualGridRow}
                                    minItemWidth={192}
                                    gap={16}
                                    estimateRowSize={(columnWidth) => Math.max(160, columnWidth) + 86}
                                    getItemKey={(species) => species.speciesKey}
                                    renderItem={(species: GbifSpecies) => (
                                        <GBIFSpeciesCard
                                            species={species}
                                            mediaBounds={gbifMediaBounds}
                                            isSpeciesNameLoading={gbif.namesLoading && (!species.commonName || !species.scientificName)}
                                            onShowSpeciesLayer={onShowSpeciesLayer}
                                            onOpenObservations={(selection) => openObservations(selection)}
                                            activeSpeciesLayer={activeSpeciesLayer}
                                            onClearSpeciesLayer={onClearSpeciesLayer}
                                        />
                                    )}
                                />
                            )
                    )}
                </div>
            </MapDrawer>
            {isPrintViewOpen && createPortal(
                <main className={styles.printChecklist}>
                    <h1>{checklistTitle}</h1>
                    <p>{printableSpecies.length.toLocaleString()} birds</p>
                    <div className={styles.printList}>
                        {printableSpecies.map((species) => (
                            <div className={styles.printRow} key={`${species.scientificName}_${species.commonName}`}>
                                <span className={styles.printCheckbox} aria-hidden='true' />
                                <span>
                                    <strong>{species.commonName}</strong>
                                    <i className={styles.printScientificName}>{species.scientificName}</i>
                                </span>
                            </div>
                        ))}
                    </div>
                </main>,
                document.body
            )}
        </>
    );
}

function formatSearchRadiusKm(radiusKm: number): string {
    return `${radiusKm.toLocaleString('en-US')} km`;
}
