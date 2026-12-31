import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { FeatureProps } from '../../geojson/types';
import type { LocationTabName } from '../../locationUtils';

export type LocationsControlProps = {
    drawerHeight: number;
    onDrawerHeightChange: (height: number) => void;
    isOpen: boolean;
    onToggle: () => void;
    onClose: () => void;
    onOpenInat: (locationName: string, tab: LocationTabName) => void;
    onOpenAstronomy: (location: AstronomyLocation, tab: LocationTabName) => void;
    onOpenTides: (location: AstronomyLocation, tab: LocationTabName) => void;
    onLocationSelected: (locationName: string) => void;
    onSearchChanged: (searchQuery: string) => void;
    onSearchCleared: () => void;
    onUniqueLocationMatch?: (locationName: string | null) => void;
    initialSearchQuery?: string;
    initialTab?: LocationTabName;
    initialFocusQuery?: string;
    expandedLocationName?: string;
    searchVersion?: number;
}

export type AstronomyLocation = {
    name: string;
    latitude: number;
    longitude: number;
}

export type LocationCollectionSource = {
    tab: LocationTabName;
    geojson: FeatureCollection<Geometry | null, FeatureProps>[];
}

export type FeatureGroup = {
    heading: Feature<Geometry | null, FeatureProps> | null;
    items: Array<{ feature: Feature<Geometry | null, FeatureProps>; featureIndex: number }>;
}

export type FeatureDetailsProps = {
    sources: LocationCollectionSource[];
    searchQuery: string;
    onClose: () => void;
    onOpenInat: (locationName: string, tab: LocationTabName) => void;
    onLocationSelected: (locationName: string) => void;
    onUniqueLocationMatch?: (locationName: string | null) => void;
    initialFocusQuery?: string;
    expandedLocationName?: string;
    onOpenAstronomy: (location: AstronomyLocation, tab: LocationTabName) => void;
    onOpenTides: (location: AstronomyLocation, tab: LocationTabName) => void;
}
