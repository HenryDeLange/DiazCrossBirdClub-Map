import { Bird, MapPinned, Share2, WavesHorizontal } from 'lucide-react';
import { memo } from 'react';
import { useMap } from 'react-leaflet';
import { formatKilometerDistance, getKilometerDistance } from '../../features/geometryMeasurements';
import { focusLocationGroup, type LocationTabName } from '../../locationUtils';
import { useUserLocation } from '../../useUserLocation';
import { LocationAstronomySummary } from './LocationAstronomySummary';
import styles from './LocationFeatureDetails.module.css';
import { LocationFeatureItem } from './LocationFeatureItem';
import { getFeatureLink } from './locationFeatureUtils';
import { PrimaryCategoryIcon } from './PrimaryCategoryIcon';
import { shareLocation } from './shareLocation';
import type { AstronomyLocation, FeatureGroup } from './types';

type LocationFeatureGroupProps = {
    group: FeatureGroup;
    groupKey: string;
    tab: LocationTabName;
    isExpanded: boolean;
    onToggle: (groupKey: string, isExpanded: boolean) => void;
    onClose: () => void;
    onOpenInat: (locationName: string, tab: LocationTabName) => void;
    onLocationSelected: (locationName: string) => void;
    onOpenAstronomy: (location: AstronomyLocation, tab: LocationTabName) => void;
    onOpenTides: (location: AstronomyLocation, tab: LocationTabName) => void;
}

export const LocationFeatureGroup = memo(function LocationFeatureGroup({
    group,
    groupKey,
    tab,
    isExpanded,
    onToggle,
    onClose,
    onOpenInat,
    onLocationSelected,
    onOpenAstronomy,
    onOpenTides
}: Readonly<LocationFeatureGroupProps>) {
    const map = useMap();
    const userLocation = useUserLocation();
    const heading = group.heading;
    const headingName = heading?.properties.name;
    const headingCoordinates = heading?.geometry?.type === 'Point' ? heading.geometry.coordinates : null;
    const headingDistanceText = userLocation && headingCoordinates
        ? `${formatKilometerDistance(getKilometerDistance(userLocation.latitude, userLocation.longitude, headingCoordinates[1], headingCoordinates[0]))} from you`
        : null;
    const itemsId = `location-group-items-${groupKey}`;
    const isSinglePointGroup = heading?.geometry?.type === 'Point' && group.items.length === 0;

    return (
        <div className={styles.group}>
            {headingName && heading && (
                <div className={styles.groupHeader}>
                    <div className={styles.groupHeaderRow}>
                        <div className={styles.groupHeaderMain}>
                            <button
                                type='button'
                                className={`${styles.categoryBadge} ${isExpanded ? styles.categoryBadgeExpanded : ''}`}
                                title={`${isExpanded ? 'Collapse' : 'Expand'} ${tab} category`}
                                aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${headingName}`}
                                aria-expanded={isExpanded}
                                aria-controls={itemsId}
                                onClick={() => onToggle(groupKey, !isExpanded)}
                            >
                                <PrimaryCategoryIcon tabLabel={tab} />
                            </button>
                            <button
                                type='button'
                                className={styles.groupTitle}
                                aria-expanded={isExpanded}
                                aria-controls={itemsId}
                                onClick={() => onToggle(groupKey, !isExpanded)}
                            >
                                {headingName}
                            </button>
                        </div>
                        <div className={styles.groupHeaderActions}>
                            <button
                                type='button'
                                className={styles.cardNav}
                                onClick={() => {
                                    onLocationSelected(headingName);
                                    void shareLocation(headingName);
                                }}
                                aria-label={`Share ${headingName}`}
                                title='Share location'
                            >
                                <Share2 className={styles.cardNavIcon} />
                            </button>
                            {!isSinglePointGroup && (
                                <button
                                    type='button'
                                    className={styles.cardNav}
                                    onClick={() => {
                                        onLocationSelected(headingName);
                                        focusLocationGroup(map, heading, group.items);
                                        onOpenInat(headingName, tab);
                                    }}
                                    aria-label={`Open iNaturalist observations near ${headingName}`}
                                    title='Open iNaturalist observations'
                                >
                                    <Bird className={styles.cardNavIcon} aria-hidden='true' />
                                </button>
                            )}
                            {!isSinglePointGroup && heading.geometry?.type === 'Point' && (
                                <LocationAstronomySummary
                                    location={{
                                        name: headingName,
                                        latitude: heading.geometry.coordinates[1],
                                        longitude: heading.geometry.coordinates[0]
                                    }}
                                    onOpen={(location) => onOpenAstronomy(location, tab)}
                                />
                            )}
                            {headingCoordinates && !isSinglePointGroup && heading.properties.category === 'title' && heading.properties.isCoastal && (
                                <button
                                    type='button'
                                    className={styles.cardNav}
                                    onClick={() => onOpenTides({
                                        name: headingName,
                                        latitude: headingCoordinates[1],
                                        longitude: headingCoordinates[0]
                                    }, tab)}
                                    aria-label={`Open tide guide for ${headingName}`}
                                    title={`Open tide guide for ${headingName}`}
                                >
                                    <WavesHorizontal className={styles.cardNavIcon} />
                                </button>
                            )}
                            <button
                                type='button'
                                className={`${styles.cardNav} ${styles.cardNavTitle}`}
                                onClick={() => {
                                    onLocationSelected(headingName);
                                    focusLocationGroup(map, heading, group.items);
                                    onClose();
                                }}
                                aria-label={`Navigate to ${headingName}`}
                                title={`Navigate to ${headingName}`}
                            >
                                <MapPinned className={styles.cardNavIcon} />
                            </button>
                        </div>
                    </div>
                    {headingDistanceText && (
                        <div className={styles.groupDistance}>{headingDistanceText}</div>
                    )}
                    {heading.properties.description && (!isSinglePointGroup || isExpanded) && (
                        <div className={styles.groupDescription}>{heading.properties.description}</div>
                    )}
                    <div className={styles.cardLinks}>
                        {getFeatureLink(heading, 'map') && (
                            <a href={getFeatureLink(heading, 'map')} target='_blank' rel='noreferrer'>Map pin</a>
                        )}
                        {getFeatureLink(heading, 'document') && (
                            <a href={getFeatureLink(heading, 'document')} target='_blank' rel='noreferrer'>Document</a>
                        )}
                        {getFeatureLink(heading, 'web') && (
                            <a href={getFeatureLink(heading, 'web')} target='_blank' rel='noreferrer'>Website</a>
                        )}
                    </div>
                </div>
            )}
            {group.items.length > 0 && (
                <div
                    id={itemsId}
                    className={`${styles.groupItemsWrap} ${isExpanded ? styles.groupItemsWrapExpanded : ''}`}
                    aria-hidden={!isExpanded}
                    inert={!isExpanded}
                >
                    <div className={styles.groupItemsInner}>
                        <ul className={styles.groupItems}>
                            {group.items.map((item) => (
                                <LocationFeatureItem key={`${item.featureIndex}_${item.feature.properties.name}_${item.feature.id ?? 'unknown'}`} item={item} onClose={onClose} />
                            ))}
                        </ul>
                    </div>
                </div>
            )}
        </div>
    );
});