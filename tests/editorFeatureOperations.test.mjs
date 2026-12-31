import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendLinePart, appendPolygonPart, countGeometryParts, removeEditorFeature, reorderEditorFeature, updateFeatureProperties } from '../src/edit/editorFeatureOperations.ts';

const point = (name, category) => ({
    type: 'Feature',
    properties: { name, category },
    geometry: { type: 'Point', coordinates: [26.5, -33.6] }
});
const line = {
    type: 'Feature',
    properties: { name: 'Route', road: 'birding' },
    geometry: { type: 'LineString', coordinates: [[26.5, -33.6], [26.6, -33.7]] }
};

test('promoting a point moves it to the title-first position', () => {
    const title = point('Old title', 'title');
    const selected = point('New title', 'spot');
    const result = updateFeatureProperties([title, line, selected], 2, { ...selected.properties, category: 'title' });

    assert.ok(result);
    assert.equal(result.features[0].properties.name, 'New title');
    assert.equal(result.features[0].properties.category, 'title');
    assert.equal(result.features[1].properties.name, 'Old title');
    assert.equal(result.features[1].properties.category, 'spot');
    assert.equal(result.features[2], line);
    assert.equal(result.selectedIndex, 0);
});

test('promoting a point to title removes its links', () => {
    const title = point('Old title', 'title');
    const selected = {
        ...point('New title', 'spot'),
        properties: { name: 'New title', category: 'spot', linkMap: 'https://example.com/map', linkDocument: 'https://example.com/doc', linkWeb: 'https://example.com' }
    };
    const result = updateFeatureProperties([title, line, selected], 2, { ...selected.properties, category: 'title' });

    assert.ok(result);
    assert.equal(result.features[0].properties.category, 'title');
    assert.equal('linkMap' in result.features[0].properties, false);
    assert.equal('linkDocument' in result.features[0].properties, false);
    assert.equal('linkWeb' in result.features[0].properties, false);
});

test('demoting a title promotes and moves the replacement title', () => {
    const selected = point('Old title', 'title');
    const replacement = { ...point('Replacement', 'spot'), properties: { name: 'Replacement', category: 'spot', linkWeb: 'https://example.com' } };
    const result = updateFeatureProperties([line, selected, replacement], 1, { ...selected.properties, category: 'spot' });

    assert.ok(result);
    assert.equal(result.features[0].properties.name, 'Replacement');
    assert.equal(result.features[0].properties.category, 'title');
    assert.equal('linkWeb' in result.features[0].properties, false);
    assert.equal(result.features[2].properties.category, 'spot');
    assert.equal(result.features[result.selectedIndex].properties.name, 'Old title');
});

test('reordering cannot move the title away from the first feature', () => {
    const features = [point('Title', 'title'), point('Spot', 'spot'), line];
    assert.equal(reorderEditorFeature(features, 0, 1), null);
    assert.equal(reorderEditorFeature(features, 1, -1), null);
    assert.ok(reorderEditorFeature(features, 2, -1));
});

test('editing properties keeps a geometry-less route title first', () => {
    const title = { type: 'Feature', properties: { name: 'Route title', category: 'title' }, geometry: null };
    const route = { ...line, properties: { ...line.properties, name: 'Route' } };
    const result = updateFeatureProperties([title, route], 1, { ...route.properties, description: 'Updated' });

    assert.ok(result);
    assert.equal(result.features[0], title);
    assert.equal(result.features[1].properties.description, 'Updated');
});

test('promoting a point is rejected while a geometry-less title exists', () => {
    const title = { type: 'Feature', properties: { name: 'Route title', category: 'title' }, geometry: null };
    const selected = point('Spot', 'spot');
    const result = updateFeatureProperties([title, line, selected], 2, { ...selected.properties, category: 'title' });

    assert.equal(result, null);
});

test('deleting a geometry-less title is rejected when no point can replace it', () => {
    const title = { type: 'Feature', properties: { name: 'Route title', category: 'title' }, geometry: null };
    assert.equal(removeEditorFeature([title, line], 0, 1), null);
});

test('appending a line part promotes a LineString and keeps properties', () => {
    const result = appendLinePart([line], 0, [[26.6, -33.7], [26.7, -33.8]]);

    assert.ok(result);
    assert.equal(result.features[0].geometry.type, 'MultiLineString');
    assert.equal(result.features[0].geometry.coordinates.length, 2);
    assert.deepEqual(result.features[0].geometry.coordinates[0], line.geometry.coordinates);
    assert.equal(result.features[0].properties, line.properties);
    assert.equal(result.selectedIndex, 0);
});

test('appending a line part to a MultiLineString adds another part', () => {
    const first = appendLinePart([line], 0, [[26.6, -33.7], [26.7, -33.8]]);
    assert.ok(first);
    const result = appendLinePart(first.features, 0, [[26.7, -33.8], [26.8, -33.9]]);

    assert.ok(result);
    assert.equal(result.features[0].geometry.type, 'MultiLineString');
    assert.equal(result.features[0].geometry.coordinates.length, 3);
});

test('appending a line part rejects wrong geometry types and bad indices', () => {
    assert.equal(appendLinePart([point('Spot', 'spot')], 0, [[26.6, -33.7], [26.7, -33.8]]), null);
    assert.equal(appendLinePart([line], 1, [[26.6, -33.7], [26.7, -33.8]]), null);
    assert.equal(appendLinePart([line], 0, [[26.6, -33.7]]), null);
});

test('appending a polygon part promotes a Polygon and keeps properties', () => {
    const polygon = {
        type: 'Feature',
        properties: { name: 'Patch' },
        geometry: { type: 'Polygon', coordinates: [[[26.5, -33.6], [26.6, -33.6], [26.6, -33.7], [26.5, -33.6]]] }
    };
    const result = appendPolygonPart([polygon], 0, [[[26.7, -33.8], [26.8, -33.8], [26.8, -33.9], [26.7, -33.8]]]);

    assert.ok(result);
    assert.equal(result.features[0].geometry.type, 'MultiPolygon');
    assert.equal(result.features[0].geometry.coordinates.length, 2);
    assert.equal(result.features[0].properties, polygon.properties);
});

test('appending a polygon part rejects lines and unclosed rings', () => {
    assert.equal(appendPolygonPart([line], 0, [[[26.7, -33.8], [26.8, -33.8], [26.8, -33.9], [26.7, -33.8]]]), null);
    assert.equal(appendPolygonPart([{ ...line, geometry: { type: 'Polygon', coordinates: [[[26.5, -33.6], [26.6, -33.6], [26.6, -33.7], [26.5, -33.6]]] } }], 0, [[[26.7, -33.8], [26.8, -33.8]]]), null);
});

test('countGeometryParts counts multi parts', () => {
    assert.equal(countGeometryParts(line.geometry), 1);
    assert.equal(countGeometryParts({ type: 'MultiLineString', coordinates: [[[1, 1], [2, 2]], [[3, 3], [4, 4]]] }), 2);
    assert.equal(countGeometryParts(null), 0);
});

test('deleting the title promotes a point and preserves selection', () => {
    const title = point('Title', 'title');
    const lineFeature = line;
    const replacement = {
        ...point('Replacement', 'spot'),
        properties: { name: 'Replacement', category: 'spot', linkMap: 'https://example.com/map', linkWeb: 'https://example.com' }
    };
    const result = removeEditorFeature([title, lineFeature, replacement], 0, 2);

    assert.ok(result);
    assert.equal('linkMap' in result.features[0].properties, false);
    assert.equal('linkWeb' in result.features[0].properties, false);
    assert.equal(result.features[0].properties.name, 'Replacement');
    assert.equal(result.features[0].properties.category, 'title');
    assert.equal(result.features[result.selectedIndex], result.features[0]);
});
