import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateFeatureCollection } from '../src/edit/geojsonValidation.ts';

const title = (properties = {}, coordinates = [26.5, -33.6]) => ({
    type: 'Feature',
    properties: { name: 'Place', category: 'title', ...properties },
    geometry: { type: 'Point', coordinates }
});
const spot = (properties = {}, coordinates = [26.6, -33.7]) => ({
    type: 'Feature',
    properties: { name: 'Spot', category: 'spot', ...properties },
    geometry: { type: 'Point', coordinates }
});
const line = (properties = {}) => ({
    type: 'Feature',
    properties: { name: 'Trail', road: 'birding', ...properties },
    geometry: { type: 'LineString', coordinates: [[26.5, -33.6], [26.6, -33.7]] }
});
const polygon = (properties = {}) => ({
    type: 'Feature',
    properties: { name: 'Area', ...properties },
    geometry: { type: 'Polygon', coordinates: [[[26.5, -33.6], [26.6, -33.6], [26.6, -33.7], [26.5, -33.6]]] }
});
const titleWithoutGeometry = (properties = {}) => ({
    type: 'Feature',
    properties: { name: 'Place', category: 'title', ...properties },
    geometry: null
});
const collection = (...features) => ({ type: 'FeatureCollection', features });

const validCases = [
    ['single spot point', collection(spot())],
    ['single title point', collection(title())],
    ['single line may omit a title', collection(line())],
    ['multi-feature collection with title first', collection(title(), spot(), line())],
    ['single geometry-less title', collection(titleWithoutGeometry())],
    ['route with geometry-less title first', collection(titleWithoutGeometry(), line())],
    ['geometry-less title with a description', collection(titleWithoutGeometry({ description: 'A loop route.' }), line())],
    ['title point may be coastal', collection(title({ isCoastal: true }), spot())],
    ['string and numeric style properties', collection(title(), polygon({ stroke: '#111111', fill: '#222222', 'stroke-width': 2, 'stroke-opacity': 0.5, 'fill-opacity': 1, visibility: true }))],
    ['non-empty links on a spot', collection(title(), spot({ linkMap: 'https://example.com/map', linkDocument: 'https://example.com/doc', linkWeb: 'https://example.com' }))]
];

for (const [name, value] of validCases) {
    test(`valid: ${name}`, () => {
        const result = validateFeatureCollection(value);
        assert.deepEqual(result.errors, []);
        assert.equal(result.valid, true);
    });
}

const invalidCases = [
    ['not a FeatureCollection', { type: 'Feature', features: [] }, /FeatureCollection/],
    ['empty feature list', collection(), /at least one feature/],
    ['multi-feature collection without a title', collection(spot(), line()), /exactly one feature with category title/],
    ['multi-feature collection with title not first', collection(spot(), title()), /exactly one feature with category title/],
    ['multi-feature collection with two titles', collection(title(), title({ name: 'Other' })), /exactly one feature with category title/],
    ['point without a category', collection({ type: 'Feature', properties: { name: 'No category' }, geometry: { type: 'Point', coordinates: [26.5, -33.6] } }), /spot or title/],
    ['point with an unknown category', collection(spot({ category: 'place' })), /spot or title/],
    ['category on a line', collection(line({ category: 'title' })), /category is only valid on a point/],
    ['isCoastal on a spot', collection(spot({ isCoastal: true })), /isCoastal must be a boolean on a title point/],
    ['non-boolean isCoastal', collection(title({ isCoastal: 'yes' })), /isCoastal must be a boolean on a title point/],
    ['road on a point', collection(spot({ road: 'drive' })), /road is only valid on a line/],
    ['unknown road value', collection(line({ road: 'walk' })), /road is only valid on a line/],
    ['empty name', collection(spot({ name: '  ' })), /non-empty name/],
    ['unsupported property', collection(spot({ colour: 'red' })), /unsupported property/],
    ['point out of range', collection(spot({}, [181, -33.7])), /invalid geometry/],
    ['line with one position', collection({ type: 'Feature', properties: { name: 'Short' }, geometry: { type: 'LineString', coordinates: [[26.5, -33.6]] } }), /invalid geometry/],
    ['unclosed polygon ring', collection({ type: 'Feature', properties: { name: 'Open' }, geometry: { type: 'Polygon', coordinates: [[[26.5, -33.6], [26.6, -33.6], [26.6, -33.7], [26.5, -33.7]]] } }), /invalid geometry/],
    ['non-string description', collection(spot({ description: 42 })), /description must be non-empty text/],
    ['empty description', collection(spot({ description: '' })), /description must be non-empty text/],
    ['whitespace description', collection(spot({ description: '   ' })), /description must be non-empty text/],
    ['non-string stroke', collection(line({ stroke: 123 })), /stroke must be non-empty text/],
    ['empty fill', collection(polygon({ fill: '' })), /fill must be non-empty text/],
    ['non-string link', collection(spot({ linkWeb: 42 })), /linkWeb must be non-empty text/],
    ['empty linkMap', collection(spot({ linkMap: '' })), /linkMap must be non-empty text/],
    ['whitespace linkDocument', collection(spot({ linkDocument: '  ' })), /linkDocument must be non-empty text/],
    ['linkMap on a title', collection(title({ linkMap: 'https://example.com/map' }), spot()), /linkMap is not allowed on a title point/],
    ['geometry-less non-title feature', collection({ type: 'Feature', properties: { name: 'No geometry', category: 'spot' }, geometry: null }), /only a title feature may have no geometry/],
    ['geometry-less title with a link', collection(titleWithoutGeometry({ linkMap: 'https://example.com/map' }), line()), /linkMap is not allowed on a title/],
    ['geometry-less title without a name', collection(titleWithoutGeometry({ name: '  ' }), line()), /non-empty name/],
    ['geometry-less title with an unsupported property', collection(titleWithoutGeometry({ colour: 'red' }), line()), /unsupported property/],
    ['geometry-less title with isCoastal', collection(titleWithoutGeometry({ isCoastal: true }), line()), /isCoastal must be a boolean on a title point/],
    ['geometry-less title with a road', collection(titleWithoutGeometry({ road: 'drive' }), line()), /road is only valid on a line/],
    ['missing geometry member', collection({ type: 'Feature', properties: { name: 'No geometry', category: 'title' } }), /unsupported or invalid geometry/],
    ['linkDocument on a title', collection(title({ linkDocument: 'https://example.com/doc' }), spot()), /linkDocument is not allowed on a title point/],
    ['linkWeb on a single title', collection(title({ linkWeb: 'https://example.com' })), /linkWeb is not allowed on a title point/],
    ['javascript link', collection(spot({ linkWeb: 'javascript:alert(1)' })), /linkWeb must use an http or https URL/],
    ['relative link', collection(spot({ linkMap: '/location' })), /linkMap must use an http or https URL/],
    ['negative stroke-width', collection(line({ 'stroke-width': -1 })), /stroke-width must be a non-negative number/],
    ['opacity above one', collection(line({ 'stroke-opacity': 2 })), /non-negative number/],
    ['visibility on a line', collection(line({ visibility: true })), /visibility must be a boolean on a polygon/],
    ['non-boolean visibility', collection(polygon({ visibility: 'yes' })), /visibility must be a boolean on a polygon/]
];

for (const [name, value, pattern] of invalidCases) {
    test(`invalid: ${name}`, () => {
        const result = validateFeatureCollection(value);
        assert.equal(result.valid, false);
        assert.ok(result.errors.some((error) => pattern.test(error)), `expected an error matching ${pattern}, got ${JSON.stringify(result.errors)}`);
    });
}
