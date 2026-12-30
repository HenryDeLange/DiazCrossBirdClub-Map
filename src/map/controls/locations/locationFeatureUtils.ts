import type { Feature, Geometry } from 'geojson';
import type { FeatureProps } from '../../geojson/types';
import { getSafeExternalUrl } from '../../geojson/linkSafety.ts';
import type { FeatureGroup } from './types';

export function buildFeatureGroups(features: Feature<Geometry, FeatureProps>[]): FeatureGroup[] {
    const namedFeatures = features
        .map((feature, featureIndex) => ({ feature, featureIndex }))
        .filter(({ feature }) => feature.properties?.name);
    const headingIndex = namedFeatures.findIndex(({ feature }) => feature.geometry.type === 'Point' && feature.properties.category === 'title');

    if (headingIndex >= 0) {
        const heading = namedFeatures[headingIndex].feature;
        const items = namedFeatures
            .filter((_, index) => index !== headingIndex)
            .map(({ feature, featureIndex }) => ({ feature, featureIndex }));
        return [{ heading, items }];
    }

    const groups: FeatureGroup[] = [];
    namedFeatures.forEach(({ feature, featureIndex }) => {
        if (feature.geometry.type === 'Point') {
            groups.push({ heading: feature, items: [] });
            return;
        }

        const currentGroup = groups[groups.length - 1];
        if (currentGroup) {
            currentGroup.items.push({ feature, featureIndex });
            return;
        }

        groups.push({ heading: null, items: [{ feature, featureIndex }] });
    });

    return groups;
}

export function filterFeatureGroups(groups: FeatureGroup[], query: string): FeatureGroup[] {
    if (!query) {
        return groups;
    }

    return groups
        .map((group) => {
            const headingMatches = matchesLocationFeatureQuery(group.heading, query);
            const filteredItems = group.items.filter(({ feature }) => matchesLocationFeatureQuery(feature, query));

            if (headingMatches || filteredItems.length > 0) {
                return {
                    ...group,
                    items: filteredItems,
                };
            }

            return null;
        })
        .filter((group): group is FeatureGroup => Boolean(group));
}

export function matchesLocationFeatureQuery(feature: Feature<Geometry, FeatureProps> | null, query: string): boolean {
    if (!feature) {
        return false;
    }

    return feature.properties.name?.trim().toLowerCase().includes(query) ?? false;
}

export function getFeatureLink(feature: Feature<Geometry, FeatureProps>, kind: 'map' | 'document' | 'web') {
    if (kind === 'map') {
        return getSafeExternalUrl(feature.properties.linkMap) ?? undefined;
    }

    if (kind === 'document') {
        return getSafeExternalUrl(feature.properties.linkDocument) ?? undefined;
    }

    return getSafeExternalUrl(feature.properties.linkWeb) ?? undefined;
}
