import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateFeatureCollection } from '../src/edit/geojsonValidation.ts';

const root = new URL('../src/assets/geojson/', import.meta.url);
const files = [];
const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.json')) files.push(full);
    }
};
walk(fileURLToPath(root));

test('bundled GeoJSON sweep covers every file', () => {
    assert.ok(files.length >= 28, `expected at least 28 bundled files, found ${files.length}`);
});

for (const file of files.sort()) {
    test(`bundled GeoJSON is valid and follows the title-first rule: ${file}`, () => {
        const collection = JSON.parse(fs.readFileSync(file, 'utf8'));
        const result = validateFeatureCollection(collection);
        assert.deepEqual(result.errors, [], result.errors.join('\n'));
        assert.equal(result.valid, true);
        if (collection.features.length > 1) {
            const titles = collection.features.filter((feature) => feature.properties?.category === 'title');
            assert.equal(titles.length, 1);
            assert.equal(collection.features[0].geometry.type, 'Point');
            assert.equal(collection.features[0].properties.category, 'title');
            assert.equal(typeof collection.features[0].properties.name, 'string');
            assert.ok(collection.features[0].properties.name.trim());
        }
    });
}
