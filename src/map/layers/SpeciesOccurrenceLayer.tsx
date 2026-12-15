import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import type { LeafletMouseEvent, TileErrorEvent } from 'leaflet';
import { PbfReader } from 'pbf';
import { useCallback, useEffect, useRef } from 'react';
import { TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { addGbifOccurrenceFilters } from '../controls/species/gbifOccurrenceFilters';
import { throttledFetchWithRetry } from '../controls/species/throttledFetch';
import { containsTilePoint, hexSearchGeometry } from './gbifHexGeometry';

export type SelectedOccurrenceHex = {
    geometry: string;
    tileCount: number;
}

export type SelectedOccurrenceScope =
    | { kind: 'hex'; hex: SelectedOccurrenceHex }
    | { kind: 'bounds'; geometry: string }
    | { kind: 'radius'; latitude: number; longitude: number; radiusKm: number }
    | { kind: 'global' };

type SpeciesOccurrenceLayerProps = {
    taxonKey: number;
    generation: number;
    enabled: boolean;
    onTileError: (generation: number, tileUrl: string) => void;
    onHexSelect: (hex: SelectedOccurrenceHex) => void;
    onHexLookupStatus: (status: 'loading' | 'done' | 'error') => void;
}

export function SpeciesOccurrenceLayer({ taxonKey, generation, enabled, onTileError, onHexSelect, onHexLookupStatus }: Readonly<SpeciesOccurrenceLayerProps>) {
    const requestRef = useRef<AbortController | null>(null);
    const hoverRequestRef = useRef<AbortController | null>(null);
    const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hoverTileRef = useRef<string | null>(null);
    const hoverPointRef = useRef<{ key: string; x: number; y: number } | null>(null);
    const tileCacheRef = useRef(new Map<string, VectorTileLayer | null>());
    const movingRef = useRef(false);
    const map = useMap();
    const params = new URLSearchParams({
        taxonKey: String(taxonKey),
        srs: 'EPSG:3857',
        style: 'classic-noborder.poly',
        bin: 'hex',
        hexPerTile: '12'
    });
    addGbifOccurrenceFilters(params);

    const loadTile = async (zoom: number, x: number, y: number, signal: AbortSignal, priority: 'high' | 'visible'): Promise<VectorTileLayer | null> => {
        const key = `${zoom}/${x}/${y}`;
        if (tileCacheRef.current.has(key)) {
            return tileCacheRef.current.get(key) ?? null;
        }
        const tileParams = new URLSearchParams({ taxonKey: String(taxonKey), srs: 'EPSG:3857', bin: 'hex', hexPerTile: '12' });
        addGbifOccurrenceFilters(tileParams);
        const url = `https://api.gbif.org/v2/map/occurrence/density/${key}.mvt?${tileParams.toString()}`;
        const response = await throttledFetchWithRetry(url, { signal }, priority);
        if (response.status !== 204 && !response.ok) {
            throw new Error(`GBIF vector tile request failed with status ${response.status}`);
        }
        const layer = response.status === 204
            ? null
            : new VectorTile(new PbfReader(new Uint8Array(await response.arrayBuffer()))).layers.occurrence ?? null;
        if (!signal.aborted) {
            tileCacheRef.current.set(key, layer);
            if (tileCacheRef.current.size > 64) {
                const oldest = tileCacheRef.current.keys().next().value;
                if (oldest !== undefined) {
                    tileCacheRef.current.delete(oldest);
                }
            }
        }
        return layer;
    };

    const getTilePosition = (event: LeafletMouseEvent) => {
        const zoom = map.getZoom() - 1;
        if (zoom < 0) {
            return null;
        }
        const point = map.project(map.wrapLatLng(event.latlng), zoom);
        const tileCount = 2 ** zoom;
        const rawX = Math.floor(point.x / 256);
        const x = ((rawX % tileCount) + tileCount) % tileCount;
        const y = Math.floor(point.y / 256);
        return y < 0 || y >= tileCount ? null : {
            zoom, x, y,
            key: `${zoom}/${x}/${y}`,
            localX: point.x / 256 - rawX,
            localY: point.y / 256 - y
        };
    };

    const clearHover = useCallback(() => {
        if (hoverTimerRef.current !== null) {
            clearTimeout(hoverTimerRef.current);
            hoverTimerRef.current = null;
        }
        hoverRequestRef.current?.abort();
        hoverRequestRef.current = null;
        hoverTileRef.current = null;
        hoverPointRef.current = null;
        map.getContainer().classList.remove('gbif-hex-hover');
    }, [map]);

    const updateHoverCursor = (layer: VectorTileLayer | null, key: string) => {
        const point = hoverPointRef.current;
        if (!point || point.key !== key) {
            return;
        }
        const ring = layer && findHexRing(layer, point.x, point.y);
        map.getContainer().classList.toggle('gbif-hex-hover', Boolean(ring));
    };

    const cancelLookup = () => {
        if (requestRef.current) {
            requestRef.current.abort();
            requestRef.current = null;
            onHexLookupStatus('done');
        }
    };

    useMapEvents({
        click: (event: LeafletMouseEvent) => {
            const target = event.originalEvent.target;
            if (!enabled || (target instanceof Element && target.closest('.leaflet-control, button, a, input, select, textarea, [role="button"]'))) {
                return;
            }
            cancelLookup();
            const position = getTilePosition(event);
            if (!position) {
                return;
            }
            const controller = new AbortController();
            requestRef.current = controller;
            onHexLookupStatus('loading');
            void loadTile(position.zoom, position.x, position.y, controller.signal, 'high')
                .then((layer) => {
                    if (!layer) {
                        return null;
                    }
                    const match = findHexRing(layer, position.localX, position.localY);
                    return match ? {
                        geometry: hexSearchGeometry(match.ring, position.x, position.y, position.zoom, layer.extent),
                        tileCount: match.count
                    } : null;
                })
                .then((hex) => {
                    if (!controller.signal.aborted) {
                        onHexLookupStatus('done');
                        if (hex) {
                            onHexSelect(hex);
                        }
                    }
                })
                .catch((error: unknown) => {
                    if (!controller.signal.aborted) {
                        console.error('Error identifying GBIF occurrence hexagon:', error);
                        onHexLookupStatus('error');
                    }
                })
                .finally(() => {
                    if (requestRef.current === controller) {
                        requestRef.current = null;
                    }
                });
        },
        mousemove: (event: LeafletMouseEvent) => {
            const target = event.originalEvent.target;
            if (!enabled || movingRef.current || (target instanceof Element && target.closest('.leaflet-control, .leaflet-interactive, button, a, input, select, textarea, [role="button"]'))) {
                clearHover();
                return;
            }
            const position = getTilePosition(event);
            if (!position) {
                clearHover();
                return;
            }
            hoverPointRef.current = { key: position.key, x: position.localX, y: position.localY };
            if (tileCacheRef.current.has(position.key)) {
                updateHoverCursor(tileCacheRef.current.get(position.key) ?? null, position.key);
                return;
            }
            map.getContainer().classList.remove('gbif-hex-hover');
            if (hoverTileRef.current === position.key) {
                return;
            }
            hoverRequestRef.current?.abort();
            if (hoverTimerRef.current !== null) {
                clearTimeout(hoverTimerRef.current);
            }
            hoverTileRef.current = position.key;
            hoverTimerRef.current = setTimeout(() => {
                hoverTimerRef.current = null;
                const controller = new AbortController();
                hoverRequestRef.current = controller;
                void loadTile(position.zoom, position.x, position.y, controller.signal, 'visible')
                    .then((layer) => {
                        if (!controller.signal.aborted) {
                            updateHoverCursor(layer, position.key);
                        }
                    })
                    .catch((error: unknown) => {
                        if (!controller.signal.aborted) {
                            console.error('Error checking GBIF hexagon under pointer:', error);
                        }
                    })
                    .finally(() => {
                        if (hoverRequestRef.current === controller) {
                            hoverRequestRef.current = null;
                            hoverTileRef.current = null;
                        }
                    });
            }, 100);
        },
        movestart: () => { movingRef.current = true; cancelLookup(); clearHover(); },
        moveend: () => { movingRef.current = false; },
        mouseout: clearHover
    });

    useEffect(() => {
        const container = map.getContainer();
        const tileCache = tileCacheRef.current;
        const clearOverControl = (event: PointerEvent) => {
            if (event.target instanceof Element && event.target.closest('.leaflet-control, .leaflet-marker-icon')) {
                clearHover();
            }
        };
        container.addEventListener('pointerover', clearOverControl, true);
        container.addEventListener('pointerleave', clearHover);
        return () => {
            container.removeEventListener('pointerover', clearOverControl, true);
            container.removeEventListener('pointerleave', clearHover);
            requestRef.current?.abort();
            clearHover();
            tileCache.clear();
        };
    }, [clearHover, generation, map]);

    useEffect(() => {
        if (!enabled) {
            requestRef.current?.abort();
            requestRef.current = null;
            clearHover();
            onHexLookupStatus('done');
        }
    }, [clearHover, enabled, onHexLookupStatus]);

    return (
        <TileLayer
            url={`https://api.gbif.org/v2/map/occurrence/density/{z}/{x}/{y}@1x.png?${params.toString()}`}
            attribution='© <a href="https://www.gbif.org/">GBIF</a>'
            minZoom={1}
            maxZoom={20}
            tileSize={512}
            zoomOffset={-1}
            opacity={0.5}
            zIndex={10}
            eventHandlers={{ tileerror: (event: TileErrorEvent) => onTileError(generation, event.tile.src) }}
        />
    );
}

function findHexRing(layer: VectorTileLayer, x: number, y: number) {
    const point = { x: x * layer.extent, y: y * layer.extent };
    for (let index = 0; index < layer.length; index++) {
        const feature = layer.feature(index);
        if (feature.type !== 3) {
            continue;
        }
        const ring = feature.loadGeometry()[0];
        if (ring && containsTilePoint(ring, point)) {
            return { ring, count: typeof feature.properties.total === 'number' ? feature.properties.total : 0 };
        }
    }
    return null;
}
