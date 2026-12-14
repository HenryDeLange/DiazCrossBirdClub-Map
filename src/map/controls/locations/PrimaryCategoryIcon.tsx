import { Binoculars, Footprints, MapPin, Route, Telescope, type LucideIcon } from 'lucide-react';
import type { LocationTabName } from '../../locationUtils';
import styles from './LocationFeatureDetails.module.css';

type PrimaryCategoryIconProps = {
    tabLabel: LocationTabName | 'All';
    className?: string;
}

export function PrimaryCategoryIcon({ tabLabel, className }: Readonly<PrimaryCategoryIconProps>) {
    const iconByTab: Partial<Record<LocationTabName | 'All', LucideIcon>> = {
        Outings: Footprints,
        Spots: Binoculars,
        Routes: Route,
        Points: Telescope
    };

    const Icon = iconByTab[tabLabel] ?? MapPin;

    return <Icon className={className ?? styles.cardNavIcon} aria-hidden='true' />;
}
