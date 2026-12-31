import type { Feature, Geometry, Polygon, Position } from 'geojson';

export type FeatureMeasurements = {
    /** Length (lines) or perimeter (polygons), in kilometres. */
    lengthKm?: number;
    /** Enclosed area, in square metres (polygons only). */
    areaM2?: number;
};

const EARTH_RADIUS_METERS = 6_371_000;

const cache = new WeakMap<Geometry, Promise<FeatureMeasurements | null>>();

/**
 * Measures a feature on a spherical Earth. Deferred to a macrotask and cached
 * per geometry so callers can show a placeholder and never block the UI.
 */
export function getFeatureMeasurements(feature: Feature<Geometry | null>): Promise<FeatureMeasurements | null> {
    const geometry = feature.geometry;
    if (!geometry) {
        return Promise.resolve(null);
    }
    const cached = cache.get(geometry);
    if (cached) {
        return cached;
    }

    const promise = (async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return measureGeometry(geometry);
    })();
    cache.set(geometry, promise);
    return promise;
}

/** Formats measurements as e.g. `2.3 km path length` or `2.3 km perimeter · 12,345 m² area`; null when empty. */
export function formatFeatureMeasurements(measurements: FeatureMeasurements | null | undefined): string | null {
    if (!measurements) {
        return null;
    }
    const parts: string[] = [];
    if (measurements.lengthKm !== undefined) {
        const label = measurements.areaM2 !== undefined ? 'perimeter' : 'path length';
        parts.push(`${measurements.lengthKm.toFixed(1)} km ${label}`);
    }
    if (measurements.areaM2 !== undefined) {
        parts.push(`${Math.round(measurements.areaM2).toLocaleString()} m² area`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
}

/** Great-circle distance between two coordinates, in kilometres. */
export function getKilometerDistance(fromLatitude: number, fromLongitude: number, toLatitude: number, toLongitude: number): number {
    return haversineMeters([fromLongitude, fromLatitude], [toLongitude, toLatitude]) / 1000;
}

/** Formats a distance in kilometres, with extra precision when close. */
export function formatKilometerDistance(distanceKm: number): string {
    return `${distanceKm < 1 ? distanceKm.toFixed(2) : distanceKm.toFixed(1)} km`;
}

function measureGeometry(geometry: Geometry): FeatureMeasurements | null {
    switch (geometry.type) {
        case 'LineString':
            return { lengthKm: lineLengthMeters(geometry.coordinates) / 1000 };
        case 'MultiLineString':
            return { lengthKm: geometry.coordinates.reduce((total, line) => total + lineLengthMeters(line), 0) / 1000 };
        case 'Polygon':
            return measurePolygon(geometry);
        case 'MultiPolygon':
            return geometry.coordinates.reduce<FeatureMeasurements>(
                (total, polygon) => {
                    const measured = measurePolygon({ type: 'Polygon', coordinates: polygon } as Polygon);
                    return {
                        lengthKm: (total.lengthKm ?? 0) + (measured.lengthKm ?? 0),
                        areaM2: (total.areaM2 ?? 0) + (measured.areaM2 ?? 0)
                    };
                },
                { lengthKm: 0, areaM2: 0 }
            );
        default:
            return null;
    }
}

function measurePolygon(geometry: Polygon): FeatureMeasurements {
    const [outerRing, ...holes] = geometry.coordinates;
    return {
        lengthKm: geometry.coordinates.reduce((total, ring) => total + lineLengthMeters(ring), 0) / 1000,
        areaM2: Math.abs(ringAreaM2(outerRing)) - holes.reduce((total, hole) => total + Math.abs(ringAreaM2(hole)), 0)
    };
}

function lineLengthMeters(coordinates: Position[]): number {
    let distance = 0;
    for (let index = 1; index < coordinates.length; index++) {
        distance += haversineMeters(coordinates[index - 1], coordinates[index]);
    }
    return distance;
}

function haversineMeters(from: Position, to: Position): number {
    const [longitude1, latitude1] = from;
    const [longitude2, latitude2] = to;
    const deltaLatitude = toRadians(latitude2 - latitude1);
    const deltaLongitude = toRadians(longitude2 - longitude1);
    const a = Math.sin(deltaLatitude / 2) ** 2
        + Math.cos(toRadians(latitude1)) * Math.cos(toRadians(latitude2)) * Math.sin(deltaLongitude / 2) ** 2;
    return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}

/** Signed spherical area of a closed ring, via the Chamberlain–Duquette formula. */
function ringAreaM2(ring: Position[]): number {
    let total = 0;
    for (let index = 1; index < ring.length; index++) {
        const [longitude1, latitude1] = ring[index - 1];
        const [longitude2, latitude2] = ring[index];
        total += toRadians(longitude2 - longitude1)
            * (2 + Math.sin(toRadians(latitude1)) + Math.sin(toRadians(latitude2)));
    }
    return total * EARTH_RADIUS_METERS ** 2 / 2;
}

function toRadians(degrees: number): number {
    return degrees * Math.PI / 180;
}
