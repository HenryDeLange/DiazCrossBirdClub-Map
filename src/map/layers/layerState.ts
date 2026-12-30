import type { Dispatch, SetStateAction } from 'react';
import { safeGetItem, safeSetJson } from '../safeStorage';

export type LayerState = {
    baseLayer: string;
    overlays: Record<string, boolean>;
}

export type LayerStateSetter = Dispatch<SetStateAction<LayerState>>;

export const baseLayerNames = ['Google Maps - Street', 'Google Maps - Hybrid', 'Google Maps - Satellite'];

export const defaultLayerState: LayerState = {
    baseLayer: 'Google Maps - Street',
    overlays: {
        'Birding Routes': true,
        'Birding Points': true,
        'Birding Spots': true,
        'Birding Outings': true
    }
};

export function persistLayerState(state: LayerState): void {
    safeSetJson('mapLayerState', state);
}

export function getInitialLayerState(): LayerState {
    const raw = safeGetItem('mapLayerState');

    if (!raw) {
        return defaultLayerState;
    }

    try {
        const parsed = JSON.parse(raw) as Partial<LayerState>;
        const parsedOverlays = parsed.overlays ?? {};
        return {
            baseLayer: baseLayerNames.includes(String(parsed.baseLayer)) ? String(parsed.baseLayer) : defaultLayerState.baseLayer,
            overlays: {
                'Birding Routes': typeof parsedOverlays['Birding Routes'] === 'boolean'
                    ? parsedOverlays['Birding Routes']
                    : typeof parsedOverlays['Birding Loops'] === 'boolean'
                        ? parsedOverlays['Birding Loops']
                        : defaultLayerState.overlays['Birding Routes'],
                'Birding Points': typeof parsedOverlays['Birding Points'] === 'boolean'
                    ? parsedOverlays['Birding Points']
                    : typeof parsedOverlays['Birding Points of Interest'] === 'boolean'
                        ? parsedOverlays['Birding Points of Interest']
                        : defaultLayerState.overlays['Birding Points'],
                'Birding Spots': typeof parsedOverlays['Birding Spots'] === 'boolean'
                    ? parsedOverlays['Birding Spots']
                    : defaultLayerState.overlays['Birding Spots'],
                'Birding Outings': typeof parsedOverlays['Birding Outings'] === 'boolean'
                    ? parsedOverlays['Birding Outings']
                    : defaultLayerState.overlays['Birding Outings']
            }
        };
    }
    catch {
        return defaultLayerState;
    }
}
