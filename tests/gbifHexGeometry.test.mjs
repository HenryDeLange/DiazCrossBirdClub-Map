import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containsTilePoint, hexSearchGeometry } from '../src/map/layers/gbifHexGeometry.ts';

const hex = [
    { x: 200, y: 100 },
    { x: 300, y: 150 },
    { x: 300, y: 250 },
    { x: 200, y: 300 },
    { x: 100, y: 250 },
    { x: 100, y: 150 },
    { x: 200, y: 100 }
];

test('only points inside or on the clicked hexagon match', () => {
    assert.equal(containsTilePoint(hex, { x: 200, y: 200 }), true);
    assert.equal(containsTilePoint(hex, { x: 100, y: 200 }), true);
    assert.equal(containsTilePoint(hex, { x: 105, y: 105 }), false);
    assert.equal(containsTilePoint(hex, { x: 350, y: 200 }), false);
});

test('a hexagon buffered into an adjacent tile produces the same search geometry', () => {
    const buffered = hex.map(({ x, y }) => ({ x: x - 4096, y }));
    assert.equal(hexSearchGeometry(hex, 0, 0, 2, 4096), hexSearchGeometry(buffered, 1, 0, 2, 4096));
});

test('hexagons crossing the antimeridian are split into valid longitude ranges', () => {
    const crossing = hex.map(({ x, y }) => ({ x: x + 3900, y: y + 1000 }));
    const geometry = hexSearchGeometry(crossing, 1, 1, 1, 4096);
    assert.match(geometry, /^MULTIPOLYGON\(/);
    const longitudes = [...geometry.matchAll(/(-?\d+\.\d+) -?\d+\.\d+/g)].map((match) => Number(match[1]));
    assert.ok(longitudes.some((longitude) => longitude === -180));
    assert.ok(longitudes.some((longitude) => longitude === 180));
    assert.ok(longitudes.every((longitude) => longitude >= -180 && longitude <= 180));
});

test('a hexagon touching the antimeridian does not create an empty second polygon', () => {
    const touching = hex.map(({ x, y }) => ({ x: x + 3796, y: y + 1000 }));
    assert.match(hexSearchGeometry(touching, 1, 1, 1, 4096), /^POLYGON\(/);
});
