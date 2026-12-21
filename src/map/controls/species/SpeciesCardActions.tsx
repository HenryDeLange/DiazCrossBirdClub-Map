import { MapPinPlus, MapPinX } from 'lucide-react';
import { SpeciesMetadataIndicators } from './SpeciesMetadataIndicators';
import styles from './SpeciesListControl.module.css';
import type { ActiveSpeciesLayer, SpeciesLayerSelection } from './types';

type SpeciesCardActionsProps = {
    attribution?: string;
    species: SpeciesLayerSelection;
    onShowSpeciesLayer: (selection: SpeciesLayerSelection) => void;
    activeSpeciesLayer: ActiveSpeciesLayer | null;
    onClearSpeciesLayer: () => void;
}

type SpeciesMapLayerButtonProps = Omit<SpeciesCardActionsProps, 'attribution'> & {
    className: string;
}

export function SpeciesCardActions({ attribution, species, onShowSpeciesLayer, activeSpeciesLayer, onClearSpeciesLayer }: Readonly<SpeciesCardActionsProps>) {
    return (
        <div className={styles.cardActions}>
            <span className={styles.cardCopyrightAction}>
                <SpeciesMetadataIndicators attribution={attribution} />
            </span>
            <SpeciesMapLayerButton
                className={styles.showMapLayerButton}
                species={species}
                onShowSpeciesLayer={onShowSpeciesLayer}
                activeSpeciesLayer={activeSpeciesLayer}
                onClearSpeciesLayer={onClearSpeciesLayer}
            />
        </div>
    );
}

export function SpeciesMapLayerButton({ className, species, onShowSpeciesLayer, activeSpeciesLayer, onClearSpeciesLayer }: Readonly<SpeciesMapLayerButtonProps>) {
    const label = species.displayName || species.scientificName;
    const isActive = activeSpeciesLayer !== null && (
        species.gbifTaxonKey === activeSpeciesLayer.taxonKey
        || normalizeScientificName(species.scientificName) === normalizeScientificName(activeSpeciesLayer.scientificName)
    );

    return (
        <button
            type='button'
            className={className}
            aria-pressed={isActive}
            onClick={() => isActive ? onClearSpeciesLayer() : onShowSpeciesLayer(species)}
            title={isActive ? `Clear ${label} map layer` : `Show ${label} on the map`}
            aria-label={isActive ? `Clear ${label} occurrence layer on the map` : `Show ${label} occurrence layer on the map`}
        >
            {isActive ? <MapPinX aria-hidden='true' /> : <MapPinPlus aria-hidden='true' />}
        </button>
    );
}

function normalizeScientificName(name: string) {
    return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
