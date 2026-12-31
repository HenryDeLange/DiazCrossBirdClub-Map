import type { FeatureCollection, Geometry } from 'geojson';
import type { FeatureProps } from '../types';

type GeoCollection = FeatureCollection<Geometry | null, FeatureProps>;

const geojsonModules = import.meta.glob<GeoCollection>('../../../assets/geojson/routes/*.json', {
	eager: true,
	import: 'default'
});

export const routes: GeoCollection[] = Object.entries(geojsonModules)
	.sort(([left], [right]) => left.localeCompare(right))
	.map(([, collection]) => collection);
