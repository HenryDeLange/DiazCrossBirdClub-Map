import { outings } from './geojson/outings';
import { routes } from './geojson/routes';
import { points } from './geojson/points';
import { spots } from './geojson/spots';
import type { LocationSource } from './locationUtils';

export const locationSources: LocationSource[] = [
    { tab: 'Outings', collections: outings },
    { tab: 'Spots', collections: spots },
    { tab: 'Routes', collections: routes },
    { tab: 'Points', collections: points }
];
