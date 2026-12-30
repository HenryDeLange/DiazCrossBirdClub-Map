import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeEditorFeature, reorderEditorFeature, updateFeatureProperties } from '../src/edit/editorFeatureOperations.ts';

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
