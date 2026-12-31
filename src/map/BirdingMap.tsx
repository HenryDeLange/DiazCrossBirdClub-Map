
import { MapPinX, ScanSearch, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MapContainer, useMap, ZoomControl } from 'react-leaflet';
import { defaultMapCenter } from '../common/defaultLocation';
import { InstallAppButton } from '../pwa/InstallAppButton';
import { PwaCacheDrawer } from '../pwa/PwaCacheDrawer';
import { useTheme } from '../theme/useTheme';
import styles from './BirdingMap.module.css';
import { MapLegendFooter } from './components/MapLegendFooter';
import { AstraControl } from './controls/AstraControl';
import { LocateControl } from './controls/LocateControl';
import { LocationsControl } from './controls/locations/LocationsControl';
import type { AstronomyLocation } from './controls/locations/types';
import { Logo } from './controls/logo/Logo';
import { OccurrenceDrawer } from './controls/species/OccurrenceDrawer';
import { SpeciesListControl } from './controls/species/SpeciesListControl';
import { throttledFetchWithRetry } from './controls/species/throttledFetch';
import type { ActiveSpeciesLayer, SpeciesLayerSelection } from './controls/species/types';
import { TidesControl } from './controls/TidesControl';
import { getInitialLayerState, persistLayerState, type LayerState } from './layers/layerState';
import { SpeciesOccurrenceLayer, type SelectedOccurrenceHex, type SelectedOccurrenceScope } from './layers/SpeciesOccurrenceLayer';
import { locationSources } from './locationSources';
import type { LocationTabName } from './locationUtils';
import { clearLocationPath, getInitialLocationKeys, resolveLocationSelection, setLocationPath } from './locationUtils';
import './map.css';
import { MapEvents } from './MapEvents';
import { clampMapCenter, safeGetItem, safeSetItem } from './safeStorage';
import { UserLocationProvider } from './UserLocationProvider';
import { MapLayers } from './MapLayers';

type OpenDrawer = 'inat' | 'locations' | 'tides' | 'astra' | 'cache' | 'occurrence' | null;
type ActiveSpeciesLayerState = ActiveSpeciesLayer & {
    displayName: string;
    generation: number;
}

function SpeciesLayerControls({ activeSpeciesLayer, onClear, onOpenVisible, onOpenSpeciesGrid }: Readonly<{
    activeSpeciesLayer: ActiveSpeciesLayerState;
    onClear: () => void;
    onOpenVisible: (geometry: string) => void;
    onOpenSpeciesGrid: (speciesName: string) => void;
}>) {
    const map = useMap();

    const openVisibleOccurrences = () => {
        const bounds = map.getBounds();
        const south = bounds.getSouth().toFixed(8);
        const west = bounds.getWest().toFixed(8);
        const north = bounds.getNorth().toFixed(8);
        const east = bounds.getEast().toFixed(8);
        const geometry = `POLYGON((${west} ${south},${east} ${south},${east} ${north},${west} ${north},${west} ${south}))`;
        onOpenVisible(geometry);
    };

    return (
        <div className={styles.speciesLayerControl}>
            <button
                type='button'
                className={styles.speciesLayerName}
                title={`Search the species grid for ${activeSpeciesLayer.displayName}`}
                aria-label={`Search the species grid for ${activeSpeciesLayer.displayName}`}
                onClick={() => onOpenSpeciesGrid(activeSpeciesLayer.displayName)}
            >
                {activeSpeciesLayer.displayName}
            </button>
            <div className={styles.speciesLayerActions} role='group' aria-label={`${activeSpeciesLayer.displayName} map layer actions`}>
                <button
                    type='button'
                    className={styles.speciesLayerAction}
                    onClick={onClear}
                    title={`Clear ${activeSpeciesLayer.displayName} map layer`}
                    aria-label={`Clear ${activeSpeciesLayer.displayName} map layer`}
                >
                    <MapPinX aria-hidden='true' />
                </button>
                <button
                    type='button'
                    className={styles.speciesLayerAction}
                    onClick={openVisibleOccurrences}
                    title={`Open observations for all visible ${activeSpeciesLayer.displayName} cells`}
                    aria-label={`Open observations for all visible ${activeSpeciesLayer.displayName} cells`}
                >
                    <ScanSearch aria-hidden='true' />
                </button>
            </div>
        </div>
    );
}

export default function BirdingMap() {
    const [initialLocation] = useState(() => {
        const keys = getInitialLocationKeys();
        return {
            keys,
            selection: resolveLocationSelection(keys, locationSources)
        };
    });
    const initialLocationKeys = initialLocation.keys;
    const initialLocationSelection = initialLocation.selection;
    const [mapHeight, setMapHeight] = useState(getViewportHeight);
    const [drawerHeight, setDrawerHeight] = useState(() => getStoredDrawerHeight(getViewportHeight()));
    const [openDrawer, setOpenDrawer] = useState<OpenDrawer>(initialLocationSelection ? 'locations' : null);
    const [astronomyLocation, setAstronomyLocation] = useState<AstronomyLocation | null>(null);
    const [tidesLocation, setTidesLocation] = useState<AstronomyLocation | null>(null);
    const [inatLocationName, setInatLocationName] = useState<string | null>(null);
    const [activeSpeciesLayer, setActiveSpeciesLayer] = useState<ActiveSpeciesLayerState | null>(null);
    const [speciesGridSearchQuery, setSpeciesGridSearchQuery] = useState('');
    const [speciesGridSearchVersion, setSpeciesGridSearchVersion] = useState(0);
    const [selectedHex, setSelectedHex] = useState<{
        id: number;
        scope: SelectedOccurrenceScope;
        species: SpeciesLayerSelection & { gbifTaxonKey: number };
        source: 'inat' | 'gbif';
    } | null>(null);
    const [speciesLayerNotice, setSpeciesLayerNotice] = useState<{ message: string; type: 'loading' | 'error' } | null>(null);
    const [locationSearchQuery, setLocationSearchQuery] = useState(initialLocationSelection?.name ?? '');
    const [locationSearchVersion, setLocationSearchVersion] = useState(0);
    const [initialFocusQuery, setInitialFocusQuery] = useState(initialLocationSelection?.name ?? '');
    const [expandedLocationName, setExpandedLocationName] = useState(initialLocationSelection?.name ?? '');
    const warnedInitialLocationKeyRef = useRef('');

    const [layerState, setLayerState] = useState<LayerState>(getInitialLayerState);
    const [selectedLocationsTab, setSelectedLocationsTab] = useState<LocationTabName | undefined>(initialLocationSelection?.tab);
    const [drawerBackTarget, setDrawerBackTarget] = useState<OpenDrawer>(null);
    const openDrawerRef = useRef<OpenDrawer>(openDrawer);
    const locationsDrawerClosingRef = useRef(false);
    const drawerHistoryEntryRef = useRef(false);
    const nestedDrawerHistoryEntryRef = useRef(false);
    const speciesLayerMatchControllerRef = useRef<AbortController | null>(null);
    const observationMatchControllerRef = useRef<AbortController | null>(null);
    const speciesLayerGenerationRef = useRef(0);
    const hexSelectionIdRef = useRef(0);
    const checkedSpeciesTileErrorsRef = useRef<Set<string>>(new Set());
    const { isDarkMode } = useTheme();

    useEffect(() => {
        const updateDimensions = () => setMapHeight(getViewportHeight());
        const updateAfterLayout = () => window.requestAnimationFrame(() => {
            window.requestAnimationFrame(updateDimensions);
        });

        const updateAfterShow = () => {
            if (document.visibilityState === 'visible') {
                updateDimensions();
                updateAfterLayout();
            }
        };

        window.addEventListener('resize', updateDimensions);
        window.addEventListener('orientationchange', updateDimensions);
        window.addEventListener('pageshow', updateAfterLayout);
        // Returning via the device back button can restore the page from the
        // back/forward cache; re-measure once it becomes visible again.
        document.addEventListener('visibilitychange', updateAfterShow);
        window.visualViewport?.addEventListener('resize', updateDimensions);
        updateAfterLayout();

        return () => {
            window.removeEventListener('resize', updateDimensions);
            window.removeEventListener('orientationchange', updateDimensions);
            window.removeEventListener('pageshow', updateAfterLayout);
            document.removeEventListener('visibilitychange', updateAfterShow);
            window.visualViewport?.removeEventListener('resize', updateDimensions);
        };
    }, []);

    const [mapView] = useState(getStoredMapView);
    const clampedDrawerHeight = clampDrawerHeight(drawerHeight, mapHeight);

    const closeLocationsDrawer = useCallback(() => {
        locationsDrawerClosingRef.current = true;
        setInitialFocusQuery('');
        setExpandedLocationName('');
        setSelectedLocationsTab(undefined);
        clearLocationPath();
    }, []);

    const closeOpenDrawerState = useCallback(() => {
        if (openDrawerRef.current === 'locations' || drawerBackTarget === 'locations') {
            closeLocationsDrawer();
        }

        setOpenDrawer(null);
        setDrawerBackTarget(null);
    }, [closeLocationsDrawer, drawerBackTarget]);

    const openNestedDrawer = useCallback((drawer: Exclude<OpenDrawer, null>) => {
        const current = openDrawerRef.current;

        if (current === 'locations') {
            setDrawerBackTarget('locations');
        }
        else if (current === 'inat') {
            setDrawerBackTarget('inat');
        }
        else {
            setDrawerBackTarget(null);
        }

        if (current === null && typeof window !== 'undefined') {
            window.history.pushState({ ...window.history.state, drawer }, '', window.location.href);
            drawerHistoryEntryRef.current = true;
            nestedDrawerHistoryEntryRef.current = false;
        }
        else if ((current === 'locations' || current === 'inat') && typeof window !== 'undefined') {
            window.history.pushState({ ...window.history.state, drawer }, '', window.location.href);
            drawerHistoryEntryRef.current = true;
            nestedDrawerHistoryEntryRef.current = true;
        }
        else if (typeof window !== 'undefined') {
            window.history.replaceState({ ...window.history.state, drawer }, '', window.location.href);
            nestedDrawerHistoryEntryRef.current = false;
        }

        setOpenDrawer(drawer);
    }, []);

    const toggleDrawer = useCallback((drawer: OpenDrawer) => {
        const current = openDrawerRef.current;

        if (current === drawer) {
            if (drawer === 'locations') {
                closeLocationsDrawer();
            }
            setOpenDrawer(null);
            setDrawerBackTarget(null);
            return;
        }

        if (current === 'locations') {
            closeLocationsDrawer();
        }

        if (current === null && typeof window !== 'undefined') {
            window.history.pushState({ ...window.history.state, drawer }, '', window.location.href);
            drawerHistoryEntryRef.current = true;
        }

        if (drawer === 'locations') {
            locationsDrawerClosingRef.current = false;
        }
        setOpenDrawer(drawer);
        setDrawerBackTarget(null);
    }, [closeLocationsDrawer]);

    const closeDrawer = useCallback(() => {
        closeOpenDrawerState();
        nestedDrawerHistoryEntryRef.current = false;

        if (drawerHistoryEntryRef.current && typeof window !== 'undefined') {
            window.history.replaceState({ ...window.history.state, drawer: null }, '', window.location.href);
        }
    }, [closeOpenDrawerState]);

    const handleShowSpeciesLayer = useCallback((selection: SpeciesLayerSelection) => {
        const generation = speciesLayerGenerationRef.current + 1;
        speciesLayerGenerationRef.current = generation;
        checkedSpeciesTileErrorsRef.current.clear();
        speciesLayerMatchControllerRef.current?.abort();
        speciesLayerMatchControllerRef.current = null;
        setActiveSpeciesLayer(null);
        setSpeciesLayerNotice(null);
        closeDrawer();

        if (typeof selection.gbifTaxonKey === 'number') {
            setActiveSpeciesLayer({
                taxonKey: selection.gbifTaxonKey,
                scientificName: selection.scientificName,
                displayName: selection.displayName,
                generation
            });
            return;
        }

        const controller = new AbortController();
        speciesLayerMatchControllerRef.current = controller;
        setSpeciesLayerNotice({
            type: 'loading',
            message: `Finding GBIF occurrences for ${selection.displayName}...`
        });

        void resolveGbifSpeciesKey(selection.scientificName, controller.signal)
            .then((taxonKey) => {
                if (controller.signal.aborted || speciesLayerGenerationRef.current !== generation) {
                    return;
                }
                setActiveSpeciesLayer({
                    taxonKey,
                    scientificName: selection.scientificName,
                    displayName: selection.displayName,
                    generation
                });
                setSpeciesLayerNotice(null);
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted) {
                    return;
                }
                console.error(`Error finding a GBIF taxon for "${selection.scientificName}":`, error);
                setSpeciesLayerNotice({
                    type: 'error',
                    message: `Could not load a GBIF occurrence layer for ${selection.displayName}.`
                });
            })
            .finally(() => {
                if (speciesLayerMatchControllerRef.current === controller) {
                    speciesLayerMatchControllerRef.current = null;
                }
            });
    }, [closeDrawer]);

    const handleClearSpeciesLayer = useCallback(() => {
        speciesLayerGenerationRef.current += 1;
        checkedSpeciesTileErrorsRef.current.clear();
        speciesLayerMatchControllerRef.current?.abort();
        speciesLayerMatchControllerRef.current = null;
        setActiveSpeciesLayer(null);
        setSpeciesLayerNotice(null);
        if (openDrawerRef.current === 'inat' || openDrawerRef.current === 'occurrence') {
            closeDrawer();
        }
    }, [closeDrawer]);

    const handleHexSelect = useCallback((hex: SelectedOccurrenceHex) => {
        if (!activeSpeciesLayer || openDrawerRef.current !== null) {
            return;
        }
        hexSelectionIdRef.current += 1;
        setSelectedHex({
            id: hexSelectionIdRef.current,
            scope: { kind: 'hex', hex },
            species: {
                gbifTaxonKey: activeSpeciesLayer.taxonKey,
                scientificName: activeSpeciesLayer.scientificName,
                displayName: activeSpeciesLayer.displayName
            },
            source: 'gbif'
        });
        openNestedDrawer('occurrence');
    }, [activeSpeciesLayer, openNestedDrawer]);

    const handleVisibleOccurrences = useCallback((geometry: string) => {
        if (!activeSpeciesLayer) {
            return;
        }
        hexSelectionIdRef.current += 1;
        setSelectedHex({
            id: hexSelectionIdRef.current,
            scope: { kind: 'bounds', geometry },
            species: {
                gbifTaxonKey: activeSpeciesLayer.taxonKey,
                scientificName: activeSpeciesLayer.scientificName,
                displayName: activeSpeciesLayer.displayName
            },
            source: 'gbif'
        });
        openNestedDrawer('occurrence');
    }, [activeSpeciesLayer, openNestedDrawer]);

    const handleOpenSpeciesObservations = useCallback((selection: SpeciesLayerSelection, scope: SelectedOccurrenceScope, source: 'inat' | 'gbif') => {
        observationMatchControllerRef.current?.abort();
        const openOccurrenceDrawer = (taxonKey: number) => {
            if (openDrawerRef.current !== 'inat') {
                return;
            }
            hexSelectionIdRef.current += 1;
            setSelectedHex({
                id: hexSelectionIdRef.current,
                scope,
                species: {
                    gbifTaxonKey: taxonKey,
                    scientificName: selection.scientificName,
                    displayName: selection.displayName
                },
                source
            });
            openNestedDrawer('occurrence');
        };

        if (typeof selection.gbifTaxonKey === 'number') {
            openOccurrenceDrawer(selection.gbifTaxonKey);
            return;
        }

        const controller = new AbortController();
        observationMatchControllerRef.current = controller;
        setSpeciesLayerNotice({
            type: 'loading',
            message: `Finding GBIF observations for ${selection.displayName}...`
        });
        void resolveGbifSpeciesKey(selection.scientificName, controller.signal)
            .then((taxonKey) => {
                if (!controller.signal.aborted) {
                    openOccurrenceDrawer(taxonKey);
                    setSpeciesLayerNotice(null);
                }
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted) {
                    return;
                }
                console.error(`Error finding GBIF observations for "${selection.scientificName}":`, error);
                setSpeciesLayerNotice({
                    type: 'error',
                    message: `Could not load observations for ${selection.displayName}.`
                });
            })
            .finally(() => {
                if (observationMatchControllerRef.current === controller) {
                    observationMatchControllerRef.current = null;
                }
            });
    }, [openNestedDrawer]);

    const handleOpenSpeciesGrid = useCallback((speciesName: string) => {
        setAstronomyLocation(null);
        setTidesLocation(null);
        setInatLocationName(null);
        setSpeciesGridSearchQuery(speciesName);
        setSpeciesGridSearchVersion((current) => current + 1);
        openNestedDrawer('inat');
    }, [openNestedDrawer]);

    const handleHexLookupStatus = useCallback((status: 'loading' | 'done' | 'error') => {
        if (status === 'loading') {
            setSpeciesLayerNotice({ type: 'loading', message: 'Checking GBIF map cell...' });
        } else if (status === 'error') {
            setSpeciesLayerNotice({ type: 'error', message: 'The GBIF map cell could not be loaded. Check your connection and try again.' });
        } else {
            setSpeciesLayerNotice((current) => current?.message === 'Checking GBIF map cell...' ? null : current);
        }
    }, []);

    const handleSpeciesLayerTileError = useCallback((generation: number, tileUrl: string) => {
        if (speciesLayerGenerationRef.current !== generation || checkedSpeciesTileErrorsRef.current.has(tileUrl)) {
            return;
        }
        checkedSpeciesTileErrorsRef.current.add(tileUrl);
        void fetch(tileUrl)
            .then((response) => {
                if (speciesLayerGenerationRef.current !== generation || response.status === 204 || response.ok) {
                    return;
                }
                console.error(`GBIF occurrence tile request failed with status ${response.status}:`, tileUrl);
                setSpeciesLayerNotice({
                    type: 'error',
                    message: 'GBIF occurrence tiles could not be loaded. Check your connection and try again.'
                });
            })
            .catch((error: unknown) => {
                if (speciesLayerGenerationRef.current !== generation) {
                    return;
                }
                console.error(`Error checking GBIF occurrence tile ${tileUrl}:`, error);
                setSpeciesLayerNotice({
                    type: 'error',
                    message: 'GBIF occurrence tiles could not be loaded. Check your connection and try again.'
                });
            });
    }, []);

    const handleDrawerBack = useCallback(() => {
        if (drawerBackTarget === null) {
            closeDrawer();
            return;
        }

        if (typeof window !== 'undefined') {
            window.history.replaceState({ ...window.history.state, drawer: drawerBackTarget }, '', window.location.href);
            if (nestedDrawerHistoryEntryRef.current) {
                nestedDrawerHistoryEntryRef.current = false;
                if (drawerBackTarget === 'locations') {
                    locationsDrawerClosingRef.current = false;
                }
                setOpenDrawer(drawerBackTarget);
                window.history.back();
                return;
            }
        }
        if (drawerBackTarget === 'locations') {
            locationsDrawerClosingRef.current = false;
        }
        setOpenDrawer(drawerBackTarget);
        setDrawerBackTarget(null);
    }, [closeDrawer, drawerBackTarget]);

    const handleLocationSelected = useCallback((locationName: string) => {
        setLocationSearchQuery(locationName);
        setLocationSearchVersion((current) => current + 1);
        setInitialFocusQuery('');
        setExpandedLocationName(locationName);
        setLocationPath(locationName);
    }, []);

    const handleLocationSearchCleared = useCallback(() => {
        setLocationSearchQuery('');
        closeLocationsDrawer();
    }, [closeLocationsDrawer]);

    const handleUniqueLocationMatch = useCallback((locationName: string | null) => {
        if (locationsDrawerClosingRef.current) {
            return;
        }

        if (locationName) {
            setInitialFocusQuery('');
            setExpandedLocationName(locationName);
            setLocationPath(locationName);
        } else {
            setInitialFocusQuery('');
            setExpandedLocationName('');
            clearLocationPath();
        }
    }, []);

    const handleOpenAstronomy = useCallback((location: AstronomyLocation, tab: LocationTabName) => {
        setInatLocationName(null);
        setTidesLocation(null);
        setSelectedLocationsTab(tab);
        setLocationSearchQuery(location.name);
        setLocationSearchVersion((current) => current + 1);
        setInitialFocusQuery('');
        setExpandedLocationName(location.name);
        setLocationPath(location.name);
        setAstronomyLocation(location);
        openNestedDrawer('astra');
    }, [openNestedDrawer]);

    const handleOpenTides = useCallback((location: AstronomyLocation, tab: LocationTabName) => {
        setAstronomyLocation(null);
        setInatLocationName(null);
        setSelectedLocationsTab(tab);
        setLocationSearchQuery(location.name);
        setLocationSearchVersion((current) => current + 1);
        setInitialFocusQuery('');
        setExpandedLocationName(location.name);
        setLocationPath(location.name);
        setTidesLocation(location);
        openNestedDrawer('tides');
    }, [openNestedDrawer]);

    const handleOpenInat = useCallback((locationName: string, tab: LocationTabName) => {
        setAstronomyLocation(null);
        setTidesLocation(null);
        setInatLocationName(locationName);
        setSelectedLocationsTab(tab);
        setSpeciesGridSearchVersion((current) => current + 1);
        openNestedDrawer('inat');
    }, [openNestedDrawer]);

    const handleTextMarkerClick = useCallback((searchText: string, tab: LocationTabName) => {
        setLocationSearchQuery(searchText);
        setLocationSearchVersion((current) => current + 1);
        setInitialFocusQuery('');
        setExpandedLocationName(searchText);
        setLocationPath(searchText);
        if (openDrawerRef.current === null && typeof window !== 'undefined') {
            window.history.pushState({ ...window.history.state, drawer: 'locations' }, '', window.location.href);
            drawerHistoryEntryRef.current = true;
        }
        locationsDrawerClosingRef.current = false;
        setOpenDrawer('locations');
        setSelectedLocationsTab(tab);
    }, []);
    const handleToggleInat = useCallback(() => {
        setInatLocationName(null);
        setAstronomyLocation(null);
        setTidesLocation(null);
        setSpeciesGridSearchVersion((current) => current + 1);
        toggleDrawer('inat');
    }, [toggleDrawer]);
    const handleToggleLocations = useCallback(() => toggleDrawer('locations'), [toggleDrawer]);
    const handleToggleTides = useCallback(() => {
        setAstronomyLocation(null);
        setInatLocationName(null);
        setTidesLocation(null);
        toggleDrawer('tides');
    }, [toggleDrawer]);
    const handleToggleAstra = useCallback(() => {
        setAstronomyLocation(null);
        setInatLocationName(null);
        setTidesLocation(null);
        toggleDrawer('astra');
    }, [toggleDrawer]);
    const handleOpenCache = useCallback(() => toggleDrawer('cache'), [toggleDrawer]);

    useEffect(() => {
        openDrawerRef.current = openDrawer;
    }, [openDrawer]);

    useEffect(() => () => {
        speciesLayerGenerationRef.current += 1;
        speciesLayerMatchControllerRef.current?.abort();
        observationMatchControllerRef.current?.abort();
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined' || openDrawer === null) {
            return;
        }

        const onPopState = (event: PopStateEvent) => {
            if (event.state?.drawer === openDrawerRef.current) {
                return;
            }

            if (drawerBackTarget !== null && openDrawerRef.current !== null) {
                nestedDrawerHistoryEntryRef.current = false;
                setOpenDrawer(drawerBackTarget);
                setDrawerBackTarget(null);
                if (typeof window !== 'undefined') {
                    window.history.replaceState({ ...window.history.state, drawer: drawerBackTarget }, '', window.location.href);
                }
                return;
            }

            drawerHistoryEntryRef.current = false;

            if (openDrawerRef.current !== null) {
                closeOpenDrawerState();
            }
        };

        window.addEventListener('popstate', onPopState);

        return () => {
            window.removeEventListener('popstate', onPopState);
        };
    }, [closeOpenDrawerState, drawerBackTarget, handleDrawerBack, openDrawer]);

    useEffect(() => {
        persistLayerState(layerState);
    }, [layerState]);

    useEffect(() => {
        const timeoutId = window.setTimeout(() => {
            safeSetItem('drawerHeight', String(drawerHeight));
        }, 250);
        return () => window.clearTimeout(timeoutId);
    }, [drawerHeight]);

    useEffect(() => {
        if (typeof window === 'undefined' || openDrawer === null) {
            return;
        }

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && openDrawerRef.current !== null) {
                event.preventDefault();
                event.stopPropagation();
                if (drawerBackTarget !== null) {
                    handleDrawerBack();
                } else {
                    closeDrawer();
                }
            }
        };

        window.addEventListener('keydown', onKeyDown);

        return () => {
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [closeDrawer, drawerBackTarget, handleDrawerBack, openDrawer]);

    useEffect(() => {
        const initialLocationKey = initialLocationKeys[0] ?? '';

        if (!initialLocationKey || initialLocationSelection || warnedInitialLocationKeyRef.current === initialLocationKey) {
            return;
        }

        warnedInitialLocationKeyRef.current = initialLocationKey;
        clearLocationPath();
        console.warn(`No location matched path: ${initialLocationKey}`);
    }, [initialLocationKeys, initialLocationSelection]);

    return (
        <MapContainer
            center={mapView.center}
            zoom={mapView.zoom}
            scrollWheelZoom
            preferCanvas
            attributionControl={false}
            zoomControl={false}
            className={`main-map ${styles.map}`}
            style={{ height: mapHeight }}
        >
            <MapSizeSync />
            <UserLocationProvider>
            <DrawerInteractionLock isOpen={openDrawer !== null} />
            <Logo />
            <SpeciesListControl
                key={`species-${speciesGridSearchVersion}`}
                drawerHeight={clampedDrawerHeight}
                onDrawerHeightChange={setDrawerHeight}
                isOpen={openDrawer === 'inat'}
                onClose={closeDrawer}
                onBack={openDrawer === 'inat' && drawerBackTarget !== null ? handleDrawerBack : undefined}
                locationName={inatLocationName ?? undefined}
                initialSearchQuery={speciesGridSearchQuery}
                onSearchChanged={setSpeciesGridSearchQuery}
                onToggle={handleToggleInat}
                onShowSpeciesLayer={handleShowSpeciesLayer}
                onOpenObservations={handleOpenSpeciesObservations}
                activeSpeciesLayer={activeSpeciesLayer}
                onClearSpeciesLayer={handleClearSpeciesLayer}
            />
            {activeSpeciesLayer && (
                <SpeciesLayerControls
                    activeSpeciesLayer={activeSpeciesLayer}
                    onClear={handleClearSpeciesLayer}
                    onOpenVisible={handleVisibleOccurrences}
                    onOpenSpeciesGrid={handleOpenSpeciesGrid}
                />
            )}
            {speciesLayerNotice && (
                <div
                    className={`${styles.speciesLayerNotice} ${speciesLayerNotice.type === 'error' ? styles.speciesLayerNoticeError : ''}`}
                    role={speciesLayerNotice.type === 'error' ? 'alert' : 'status'}
                >
                    <span>{speciesLayerNotice.message}</span>
                    <button
                        type='button'
                        className={styles.speciesLayerNoticeClose}
                        onClick={() => setSpeciesLayerNotice(null)}
                        aria-label='Dismiss map layer message'
                    >
                        <X aria-hidden='true' />
                    </button>
                </div>
            )}
            <LocationsControl
                drawerHeight={clampedDrawerHeight}
                onDrawerHeightChange={setDrawerHeight}
                isOpen={openDrawer === 'locations'}
                onToggle={handleToggleLocations}
                onClose={closeDrawer}
                onOpenInat={handleOpenInat}
                onOpenAstronomy={handleOpenAstronomy}
                onOpenTides={handleOpenTides}
                onLocationSelected={handleLocationSelected}
                onSearchCleared={handleLocationSearchCleared}
                onUniqueLocationMatch={handleUniqueLocationMatch}
                initialSearchQuery={locationSearchQuery}
                initialTab={selectedLocationsTab}
                initialFocusQuery={initialFocusQuery || undefined}
                expandedLocationName={expandedLocationName || undefined}
                searchVersion={locationSearchVersion}
                onSearchChanged={setLocationSearchQuery}
            />
            <TidesControl
                drawerHeight={clampedDrawerHeight}
                onDrawerHeightChange={setDrawerHeight}
                isOpen={openDrawer === 'tides'}
                onClose={closeDrawer}
                onBack={openDrawer === 'tides' && drawerBackTarget !== null ? handleDrawerBack : undefined}
                onToggle={handleToggleTides}
                coordinates={tidesLocation}
                locationName={tidesLocation?.name}
            />
            <AstraControl
                drawerHeight={clampedDrawerHeight}
                onDrawerHeightChange={setDrawerHeight}
                isOpen={openDrawer === 'astra'}
                onClose={closeDrawer}
                onBack={openDrawer === 'astra' && drawerBackTarget !== null ? handleDrawerBack : undefined}
                coordinates={astronomyLocation}
                locationName={astronomyLocation?.name}
                onToggle={handleToggleAstra}
            />
            <InstallAppButton />
            <MapLegendFooter onOpenCache={handleOpenCache} />
            <PwaCacheDrawer
                isOpen={openDrawer === 'cache'}
                onClose={closeDrawer}
                height={clampedDrawerHeight}
                onHeightChange={setDrawerHeight}
            />
            {selectedHex && (
                <OccurrenceDrawer
                    key={`occurrence-${selectedHex.id}`}
                    scope={selectedHex.scope}
                    species={selectedHex.species}
                    source={selectedHex.source}
                    isOpen={openDrawer === 'occurrence'}
                    onClose={closeDrawer}
                    onBack={openDrawer === 'occurrence' && drawerBackTarget === 'inat' ? handleDrawerBack : undefined}
                    height={clampedDrawerHeight}
                    onHeightChange={setDrawerHeight}
                    activeSpeciesLayer={activeSpeciesLayer}
                    onShowSpeciesLayer={handleShowSpeciesLayer}
                    onClearSpeciesLayer={handleClearSpeciesLayer}
                />
            )}
            <ZoomControl position='bottomright' />
            <LocateControl />
            <MapLayers
                isDarkMode={isDarkMode}
                layerState={layerState}
                onLayerStateChange={setLayerState}
                onTextMarkerClick={handleTextMarkerClick}
            />
            {activeSpeciesLayer && (
                <SpeciesOccurrenceLayer
                    taxonKey={activeSpeciesLayer.taxonKey}
                    generation={activeSpeciesLayer.generation}
                    enabled={openDrawer === null}
                    onTileError={handleSpeciesLayerTileError}
                    onHexSelect={handleHexSelect}
                    onHexLookupStatus={handleHexLookupStatus}
                />
            )}
            <MapEvents />
            </UserLocationProvider>
        </MapContainer>
    );
}

const drawerMinHeight = 180;
const defaultMapZoom = 11;
const maxMapZoom = 20;

type GbifSpeciesMatchResponse = {
    matchType?: string;
    speciesKey?: number;
}

async function resolveGbifSpeciesKey(scientificName: string, signal: AbortSignal): Promise<number> {
    const params = new URLSearchParams({ name: scientificName, strict: 'true' });
    const response = await throttledFetchWithRetry(`https://api.gbif.org/v1/species/match?${params.toString()}`, { signal });
    if (!response.ok) {
        throw new Error(`GBIF species matching failed with status ${response.status}`);
    }

    const match = await response.json() as GbifSpeciesMatchResponse;
    if (match.matchType !== 'EXACT' || typeof match.speciesKey !== 'number') {
        throw new Error(`No exact GBIF species match was found for "${scientificName}"`);
    }
    return match.speciesKey;
}

type MapView = {
    center: { lat: number; lng: number };
    zoom: number;
}

function getStoredMapView(): MapView {
    const center = getStoredMapCenter();
    const storedZoomValue = safeGetItem('mapZoom');
    const storedZoom = storedZoomValue === null ? Number.NaN : Number(storedZoomValue);
    const zoom = Number.isFinite(storedZoom) ? Math.min(Math.max(storedZoom, 0), maxMapZoom) : defaultMapZoom;

    return { center, zoom };
}

function getStoredMapCenter(): { lat: number; lng: number } {
    const storedCenter = safeGetItem('mapCenter');
    if (!storedCenter) {
        return defaultMapCenter;
    }

    try {
        const parsed: unknown = JSON.parse(storedCenter);
        if (isMapCenter(parsed)) {
            return clampMapCenter(parsed);
        }
    }
    catch {
        return defaultMapCenter;
    }

    return defaultMapCenter;
}

function isMapCenter(value: unknown): value is { lat: number; lng: number } {
    if (!value || typeof value !== 'object') {
        return false;
    }

    const center = value as { lat?: unknown; lng?: unknown };
    return typeof center.lat === 'number'
        && Number.isFinite(center.lat)
        && typeof center.lng === 'number'
        && Number.isFinite(center.lng);
}

function getDefaultDrawerHeight(viewportHeight: number): number {
    return clampDrawerHeight(Math.min(viewportHeight * (2 / 3), 780), viewportHeight);
}

function getStoredDrawerHeight(viewportHeight: number): number {
    const storedValue = safeGetItem('drawerHeight');
    const storedHeight = storedValue === null ? Number.NaN : Number(storedValue);
    return Number.isFinite(storedHeight) ? clampDrawerHeight(storedHeight, viewportHeight) : getDefaultDrawerHeight(viewportHeight);
}

function clampDrawerHeight(height: number, viewportHeight: number): number {
    return Math.min(Math.max(height, drawerMinHeight), Math.max(drawerMinHeight, viewportHeight - 8));
}

function getViewportHeight(): number {
    // Prefer the layout viewport: unlike visualViewport it is unaffected by
    // pinch-zoom or browser-UI transitions, which could otherwise leave a
    // blank strip under the map when returning from another page.
    const layoutHeight = Math.round(document.documentElement.clientHeight);
    const visualViewportHeight = Math.round(window.visualViewport?.height ?? 0);
    return Math.max(layoutHeight, visualViewportHeight, 1);
}

function MapSizeSync() {
    const map = useMap();

    useEffect(() => {
        const invalidateSize = () => map.invalidateSize({ pan: false, animate: false });
        // The container height is driven by React state (mapHeight), which
        // changes via visualViewport/pageshow without a window resize, so
        // Leaflet's own resize handling never runs and its internal size
        // goes stale, leaving the bottom of the map unrendered.
        const observer = new ResizeObserver(invalidateSize);
        observer.observe(map.getContainer());
        // Returning via the device back button can restore this page from
        // the back/forward cache, where React effects do not re-run; the
        // ResizeObserver also stays registered on the restored page.
        const handlePageShow = (event: PageTransitionEvent) => {
            if (event.persisted) {
                requestAnimationFrame(invalidateSize);
            }
        };
        window.addEventListener('pageshow', handlePageShow);
        return () => {
            observer.disconnect();
            window.removeEventListener('pageshow', handlePageShow);
        };
    }, [map]);

    return null;
}

function DrawerInteractionLock({ isOpen }: Readonly<{ isOpen: boolean }>) {
    const map = useMap();

    useEffect(() => {
        const interactionMethods = [
            map.dragging,
            map.scrollWheelZoom,
            map.doubleClickZoom,
            map.touchZoom,
            map.boxZoom,
            map.keyboard
        ];

        interactionMethods.forEach((handler) => {
            if (isOpen) {
                handler.disable();
            }
            else {
                handler.enable();
            }
        });
    }, [isOpen, map]);

    return null;
}
