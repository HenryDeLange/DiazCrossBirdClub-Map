import type { Position } from 'geojson';
import type { FeatureProps } from '../map/geojson/types';
import type { EditorFeature } from './geojsonValidation';

export type FeatureOperationResult = {
    features: EditorFeature[];
    selectedIndex: number;
}

export function updateFeatureProperties(
    features: readonly EditorFeature[],
    selectedIndex: number,
    properties: FeatureProps
): FeatureOperationResult | null {
    const selected = features[selectedIndex];
    if (!selected) {
        return null;
    }

    const updatedFeatures = [...features];
    let selectedProperties = properties;
    if (selected.geometry?.type === 'Point' && properties.category !== selected.properties.category) {
        if (properties.category === 'title') {
            // A geometry-less title cannot be demoted to a spot, so promoting
            // another feature would leave two titles.
            if (updatedFeatures.some((item, index) => index !== selectedIndex
                && item.geometry === null && item.properties.category === 'title')) {
                return null;
            }
            let isCoastal = properties.isCoastal;
            updatedFeatures.forEach((item, index) => {
                if (index === selectedIndex || item.geometry?.type !== 'Point' || item.properties.category !== 'title') {
                    return;
                }
                if (item.properties.isCoastal !== undefined) {
                    isCoastal = item.properties.isCoastal;
                }
                const demotedProperties: FeatureProps = { ...item.properties, category: 'spot' };
                delete demotedProperties.isCoastal;
                updatedFeatures[index] = { ...item, properties: demotedProperties };
            });
            selectedProperties = { ...properties };
            if (isCoastal !== undefined) {
                selectedProperties.isCoastal = isCoastal;
            }
        }
        else if (selected.properties.category === 'title') {
            const replacementIndex = updatedFeatures.findIndex((item, index) =>
                index !== selectedIndex && item.geometry?.type === 'Point'
            );
            if (replacementIndex < 0 && updatedFeatures.length > 1) {
                return null;
            }
            if (replacementIndex >= 0) {
                const replacement = updatedFeatures[replacementIndex];
                const replacementProperties: FeatureProps = removeLinks({ ...replacement.properties, category: 'title' });
                const isCoastal = selected.properties.isCoastal ?? properties.isCoastal ?? replacement.properties.isCoastal;
                if (isCoastal !== undefined) {
                    replacementProperties.isCoastal = isCoastal;
                }
                else {
                    delete replacementProperties.isCoastal;
                }
                updatedFeatures[replacementIndex] = { ...replacement, properties: replacementProperties };
            }
            selectedProperties = { ...properties };
            delete selectedProperties.isCoastal;
        }
    }

    if (selectedProperties.category === 'title') {
        selectedProperties = removeLinks(selectedProperties);
    }

    const selectedFeature = { ...selected, properties: selectedProperties };
    updatedFeatures[selectedIndex] = selectedFeature;

    if (updatedFeatures.length > 1) {
        moveTitleToStart(updatedFeatures);
    }

    return {
        features: updatedFeatures,
        selectedIndex: updatedFeatures.indexOf(selectedFeature)
    };
}

export function reorderEditorFeature(
    features: readonly EditorFeature[],
    index: number,
    direction: -1 | 1
): FeatureOperationResult | null {
    const nextIndex = index + direction;
    if (!features[index] || nextIndex < 0 || nextIndex >= features.length) {
        return null;
    }

    const reordered = [...features];
    [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
    if (reordered.length > 1 && reordered[0]?.properties.category !== 'title') {
        return null;
    }

    return { features: reordered, selectedIndex: nextIndex };
}

export function removeEditorFeature(
    features: readonly EditorFeature[],
    index: number,
    selectedIndex: number
): FeatureOperationResult | null {
    const removed = features[index];
    if (!removed) {
        return null;
    }

    const remaining = features.filter((_feature, featureIndex) => featureIndex !== index);
    let selectedReplacementIndex = -1;
    if (removed.properties.category === 'title') {
        const replacementIndex = remaining.findIndex((item) => item.geometry?.type === 'Point');
        if (replacementIndex < 0 && remaining.length > 0) {
            return null;
        }
        if (replacementIndex >= 0) {
            const replacement = remaining[replacementIndex];
            const replacementProperties: FeatureProps = removeLinks({ ...replacement.properties, category: 'title' });
            replacementProperties.isCoastal ??= removed.properties.isCoastal;
            if (replacementProperties.isCoastal === undefined) {
                delete replacementProperties.isCoastal;
            }
            remaining[replacementIndex] = { ...replacement, properties: replacementProperties };
            moveTitleToStart(remaining);
            selectedReplacementIndex = replacement === features[selectedIndex] ? 0 : -1;
        }
    }

    const adjustedSelection = selectedIndex === index
        ? Math.min(index, remaining.length - 1)
        : selectedIndex > index ? selectedIndex - 1 : selectedIndex;
    const selectedFeature = features[selectedIndex];
    const movedSelection = selectedFeature ? remaining.indexOf(selectedFeature) : -1;

    return {
        features: remaining,
        selectedIndex: selectedReplacementIndex >= 0
            ? selectedReplacementIndex
            : movedSelection >= 0 ? movedSelection : Math.max(0, adjustedSelection)
    };
}

export function appendLinePart(
    features: readonly EditorFeature[],
    index: number,
    coordinates: Position[]
): FeatureOperationResult | null {
    const target = features[index];
    if (!target || coordinates.length < 2 || (target.geometry?.type !== 'LineString' && target.geometry?.type !== 'MultiLineString')) {
        return null;
    }
    const geometry = target.geometry.type === 'LineString'
        ? { type: 'MultiLineString' as const, coordinates: [target.geometry.coordinates, coordinates] }
        : { type: 'MultiLineString' as const, coordinates: [...target.geometry.coordinates, coordinates] };
    const updatedFeatures = [...features];
    updatedFeatures[index] = { ...target, geometry };
    return { features: updatedFeatures, selectedIndex: index };
}

export function appendPolygonPart(
    features: readonly EditorFeature[],
    index: number,
    coordinates: Position[][]
): FeatureOperationResult | null {
    const target = features[index];
    const geometry = target?.geometry;
    if (!target
        || !geometry
        || coordinates.length === 0
        || coordinates.some((ring) => ring.length < 4)
        || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) {
        return null;
    }
    const updatedGeometry = geometry.type === 'Polygon'
        ? { type: 'MultiPolygon' as const, coordinates: [geometry.coordinates, coordinates] as Position[][][] }
        : { type: 'MultiPolygon' as const, coordinates: [...geometry.coordinates, coordinates] as Position[][][] };
    const updatedFeatures = [...features];
    updatedFeatures[index] = { ...target, geometry: updatedGeometry };
    return { features: updatedFeatures, selectedIndex: index };
}

export function countGeometryParts(geometry: EditorFeature['geometry']): number {
    if (!geometry) {
        return 0;
    }
    if (geometry.type === 'MultiLineString' || geometry.type === 'MultiPolygon') {
        return geometry.coordinates.length;
    }
    return 1;
}

function removeLinks(properties: FeatureProps): FeatureProps {
    const updated: FeatureProps = { ...properties };
    delete updated.linkMap;
    delete updated.linkDocument;
    delete updated.linkWeb;
    return updated;
}

function moveTitleToStart(features: EditorFeature[]): void {
    const titleIndex = features.findIndex((item) => item.properties.category === 'title');
    if (titleIndex > 0) {
        const [title] = features.splice(titleIndex, 1);
        features.unshift(title);
    }
}
