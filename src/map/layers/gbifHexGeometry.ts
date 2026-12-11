export type TilePoint = { x: number; y: number };

type Coordinate = [number, number];

export function containsTilePoint(ring: readonly TilePoint[], point: TilePoint): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i];
        const b = ring[j];
        const cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
        if (Math.abs(cross) < 1e-8
            && point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x)
            && point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)) {
            return true;
        }
        if ((a.y > point.y) !== (b.y > point.y)
            && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) {
            inside = !inside;
        }
    }
    return inside;
}

export function hexSearchGeometry(ring: readonly TilePoint[], x: number, y: number, zoom: number, extent: number): string {
    const worldSize = 2 ** zoom;
    const coordinates: Coordinate[] = [];
    for (let i = 0; i < ring.length - 1; i++) {
        const start = ring[i];
        const end = ring[i + 1];
        // Mercator edges curve in latitude/longitude, so sample them before searching.
        for (let step = 0; step < 16; step++) {
            const fraction = step / 16;
            const worldX = (x + (start.x + (end.x - start.x) * fraction) / extent) / worldSize;
            const worldY = (y + (start.y + (end.y - start.y) * fraction) / extent) / worldSize;
            coordinates.push([
                worldX * 360 - 180,
                Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY))) * 180 / Math.PI
            ]);
        }
    }

    const minLongitude = Math.min(...coordinates.map(([longitude]) => longitude));
    const maxLongitude = Math.max(...coordinates.map(([longitude]) => longitude));
    const polygons: Coordinate[][] = [];
    for (let world = Math.floor((minLongitude + 180) / 360); world <= Math.floor((maxLongitude + 180) / 360); world++) {
        const west = world * 360 - 180;
        const east = west + 360;
        const clipped = clipLongitude(clipLongitude(coordinates, west, true), east, false);
        if (clipped.length >= 3 && hasArea(clipped)) {
            polygons.push(clipped.map(([longitude, latitude]) => [longitude - world * 360, latitude]));
        }
    }
    if (polygons.length === 0) {
        throw new Error('GBIF hexagon has no valid search geometry.');
    }

    const rings = polygons.map((polygon) => {
        const closed = [...polygon, polygon[0]];
        return `(${closed.map(([longitude, latitude]) => `${longitude.toFixed(8)} ${latitude.toFixed(8)}`).join(',')})`;
    });
    return rings.length === 1
        ? `POLYGON(${rings[0]})`
        : `MULTIPOLYGON(${rings.map((item) => `(${item})`).join(',')})`;
}

function hasArea(polygon: readonly Coordinate[]): boolean {
    const [originX, originY] = polygon[0];
    let twiceArea = 0;
    for (let i = 0; i < polygon.length; i++) {
        const [x1, y1] = polygon[i];
        const [x2, y2] = polygon[(i + 1) % polygon.length];
        twiceArea += (x1 - originX) * (y2 - originY) - (x2 - originX) * (y1 - originY);
    }
    return twiceArea !== 0;
}

function clipLongitude(polygon: readonly Coordinate[], boundary: number, keepGreater: boolean): Coordinate[] {
    if (polygon.length === 0) {
        return [];
    }
    const result: Coordinate[] = [];
    let previous = polygon[polygon.length - 1];
    let previousInside = keepGreater ? previous[0] >= boundary : previous[0] <= boundary;
    for (const current of polygon) {
        const currentInside = keepGreater ? current[0] >= boundary : current[0] <= boundary;
        if (currentInside !== previousInside) {
            const fraction = (boundary - previous[0]) / (current[0] - previous[0]);
            result.push([boundary, previous[1] + fraction * (current[1] - previous[1])]);
        }
        if (currentInside) {
            result.push(current);
        }
        previous = current;
        previousInside = currentInside;
    }
    return result;
}
