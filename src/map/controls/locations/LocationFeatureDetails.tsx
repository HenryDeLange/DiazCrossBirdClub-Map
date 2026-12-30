import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMap } from 'react-leaflet';
import drawerStyles from '../../components/MapDrawer.module.css';
import { findLocationGroupByName, focusLocationGroup } from '../../locationUtils';
import styles from './LocationFeatureDetails.module.css';
import { LocationFeatureGroup } from './LocationFeatureGroup';
import { buildFeatureGroups, filterFeatureGroups, matchesLocationFeatureQuery } from './locationFeatureUtils';
import type { FeatureDetailsProps, FeatureGroup } from './types';

export function LocationFeatureDetails({
    sources,
    searchQuery,
    onClose,
    onOpenInat,
    onLocationSelected,
    onUniqueLocationMatch = () => {},
    initialFocusQuery,
    expandedLocationName,
    onOpenAstronomy,
    onOpenTides
}: Readonly<FeatureDetailsProps>) {
    const map = useMap();
    const normalizedQuery = searchQuery.trim().toLowerCase();
    const hasHandledInitialFocus = useRef(false);
    const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
    const sourceGeojson = useMemo(() => sources.flatMap(({ geojson }) => geojson), [sources]);
    const handleGroupToggle = useCallback((groupKey: string, isExpanded: boolean) => {
        const expansionKey = getExpansionKey(normalizedQuery, groupKey);
        setExpandedGroups((current) => ({ ...current, [expansionKey]: isExpanded }));
    }, [normalizedQuery]);

    useEffect(() => {
        if (!initialFocusQuery || hasHandledInitialFocus.current) {
            return;
        }

        const locationGroup = findLocationGroupByName(sourceGeojson, initialFocusQuery);
        hasHandledInitialFocus.current = true;

        if (!locationGroup) {
            console.warn(`No location matched path: ${initialFocusQuery}`);
            return;
        }

        focusLocationGroup(map, locationGroup.heading, locationGroup.items);
    }, [initialFocusQuery, map, sourceGeojson]);

    const allGroups = useMemo(() => sources
        .flatMap(({ tab, geojson }) => geojson.flatMap((geojsonObject, collectionIndex) => (
            filterFeatureGroups(buildFeatureGroups(geojsonObject.features), normalizedQuery).map((group, groupIndex) => ({
                id: `${tab}-${collectionIndex}-${groupIndex}`,
                tab,
                group: {
                    ...group,
                    items: [...group.items].sort(compareLocationItems)
                }
            }))
        )))
        .sort((left, right) => compareNames(getGroupName(left.group), getGroupName(right.group))), [normalizedQuery, sources]);

    const uniqueLocationMatch = useMemo(() => {
        if (!normalizedQuery) {
            return null;
        }

        const matchedLocationNames = new Set<string>();
        allGroups.forEach(({ group }) => {
            const headingMatches = matchesLocationFeatureQuery(group.heading, normalizedQuery);
            const matchingItems = group.items.filter(({ feature }) =>
                matchesLocationFeatureQuery(feature, normalizedQuery));

            if (group.heading) {
                if (headingMatches) {
                    const headingName = group.heading.properties.name?.trim();
                    if (headingName) {
                        matchedLocationNames.add(headingName);
                    }
                }
                matchingItems.forEach(({ feature }) => {
                    const itemName = feature.properties.name?.trim();
                    if (itemName) {
                        matchedLocationNames.add(itemName);
                    }
                });
                return;
            }

            matchingItems.forEach(({ feature }) => {
                const itemName = feature.properties.name?.trim();
                if (itemName) {
                    matchedLocationNames.add(itemName);
                }
            });
        });

        return matchedLocationNames.size === 1
            ? matchedLocationNames.values().next().value as string
            : null;
    }, [allGroups, normalizedQuery]);

    useEffect(() => {
        if (!normalizedQuery) {
            onUniqueLocationMatch(null);
            return;
        }

        if (!uniqueLocationMatch) {
            onUniqueLocationMatch(null);
            return;
        }

        onUniqueLocationMatch(uniqueLocationMatch);

        for (const { group } of allGroups) {
            if (group.heading?.properties.name === uniqueLocationMatch) {
                focusLocationGroup(map, group.heading, group.items);
                return;
            }

            const matchingItem = group.items.find(({ feature }) => feature.properties.name === uniqueLocationMatch);
            if (matchingItem) {
                focusLocationGroup(map, matchingItem.feature, []);
                return;
            }
        }
    }, [allGroups, map, normalizedQuery, onUniqueLocationMatch, uniqueLocationMatch]);

    if (allGroups.length === 0) {
        return <div className={drawerStyles.empty}>No locations match your search.</div>;
    }

    return (
        <div className={styles.list}>
            {allGroups.map(({ group, tab, id: groupKey }) => {
                const isInitiallyExpandedGroup = expandedLocationName
                    ? groupContainsLocation(group, expandedLocationName)
                    : false;
                const expansionKey = getExpansionKey(normalizedQuery, groupKey);
                const isExpanded = normalizedQuery && uniqueLocationMatch
                    ? groupContainsLocation(group, uniqueLocationMatch)
                    : expandedGroups[expansionKey] ?? isInitiallyExpandedGroup;

                return (
                    <LocationFeatureGroup
                        key={groupKey}
                        group={group}
                        groupKey={groupKey}
                        tab={tab}
                        isExpanded={isExpanded}
                        onToggle={handleGroupToggle}
                        onClose={onClose}
                        onOpenInat={onOpenInat}
                        onLocationSelected={onLocationSelected}
                        onOpenAstronomy={onOpenAstronomy}
                        onOpenTides={onOpenTides}
                    />
                );
            })}
        </div>
    );
}

function groupContainsLocation(group: FeatureGroup, locationName: string): boolean {
    return group.heading?.properties.name === locationName
        || group.items.some(({ feature }) => feature.properties.name === locationName);
}

function compareLocationItems(left: FeatureGroup['items'][number], right: FeatureGroup['items'][number]): number {
    return compareNames(left.feature.properties.name ?? '', right.feature.properties.name ?? '');
}

function getGroupName(group: FeatureGroup): string {
    return group.heading?.properties.name ?? group.items[0]?.feature.properties.name ?? '';
}

function compareNames(left: string, right: string): number {
    return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
}

function getExpansionKey(searchQuery: string, groupKey: string): string {
    return searchQuery ? `search:${searchQuery}:${groupKey}` : `location:${groupKey}`;
}
