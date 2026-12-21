import type { INatConservationStatus, INatCount, INatSpeciesCount } from '../../iNatTypes';
import type { SelectedOccurrenceScope } from '../../layers/SpeciesOccurrenceLayer';

export type GbifSpecies = {
    speciesKey: number;
    commonName?: string;
    scientificName?: string;
    occurrenceCount: number;
    conservationStatus?: INatConservationStatus;
    globalSearch?: boolean;
}

export type GbifSpeciesDetails = {
    commonName: string;
    scientificName: string;
}

export type CommonNameLanguage = 'en' | 'af';

export type ActiveSpeciesLayer = {
    taxonKey: number;
    scientificName: string;
}

export type SpeciesLayerSelection = {
    gbifTaxonKey?: number;
    scientificName: string;
    displayName: string;
    externalUrl?: string;
}

export type SpeciesImage = {
    id: string;
    source: 'inat' | 'gbif';
    kind?: 'image' | 'audio';
    thumbnailUrl: string;
    largeUrl?: string;
    fullUrl: string;
    audioUrl?: string;
    attribution?: string;
    credits?: SpeciesImageCredits;
    location?: SpeciesImageLocation;
    labels: string[];
}

export type SpeciesImageCredits = {
    creator?: string;
    rightsHolder?: string;
    license?: string;
    source?: string;
}

export type SpeciesImageLocation = {
    country?: string;
    stateProvince?: string;
    region?: string;
}

export type SpeciesListControlProps = {
    drawerHeight: number;
    onDrawerHeightChange: (height: number) => void;
    isOpen: boolean;
    onToggle: () => void;
    initialSearchQuery?: string;
    onSearchChanged: (searchQuery: string) => void;
    onClose: () => void;
    onBack?: () => void;
    locationName?: string;
    onShowSpeciesLayer: (selection: SpeciesLayerSelection) => void;
    onOpenObservations: (selection: SpeciesLayerSelection, scope: SelectedOccurrenceScope, source: 'inat' | 'gbif') => void;
    activeSpeciesLayer: ActiveSpeciesLayer | null;
    onClearSpeciesLayer: () => void;
}

export type INatSpeciesCardProps = {
    speciesCount: INatCount;
    commonName: string;
    onShowSpeciesLayer: (selection: SpeciesLayerSelection) => void;
    onOpenObservations: (selection: SpeciesLayerSelection) => void;
    activeSpeciesLayer: ActiveSpeciesLayer | null;
    onClearSpeciesLayer: () => void;
}

export type UseSpeciesObservationsResult = {
    data: INatSpeciesCount | null;
    loading: boolean;
    error: boolean;
    localizedNamesLoading: boolean;
    localizedNamesError: boolean;
    inatUrl: string;
    reset: () => void;
    retryLocalizedNames: () => void;
}
