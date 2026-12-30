import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    fetchGitHubGeoJsonFile,
    getGitHubFileUrl,
    getRawGitHubUrl
} from '../src/edit/githubUrls.ts';

const path = 'src/assets/geojson/spots/boknesLagoon.json';
const allowed = [path, 'src/assets/geojson/routes/alexandria.json'];

test('getGitHubFileUrl builds encoded edit URLs on main', () => {
    assert.equal(
        getGitHubFileUrl(path, 'edit'),
        'https://github.com/HenryDeLange/DiazCrossBirdClub-Map/edit/main/src/assets/geojson/spots/boknesLagoon.json'
    );
});

test('getGitHubFileUrl builds delete URLs', () => {
    assert.equal(
        getGitHubFileUrl(path, 'delete'),
        'https://github.com/HenryDeLange/DiazCrossBirdClub-Map/delete/main/src/assets/geojson/spots/boknesLagoon.json'
    );
});

test('getGitHubFileUrl for new files targets the parent directory', () => {
    assert.equal(
        getGitHubFileUrl('src/assets/geojson/spots/newPlace.json', 'new'),
        'https://github.com/HenryDeLange/DiazCrossBirdClub-Map/new/main/src/assets/geojson/spots'
    );
});

test('getGitHubFileUrl encodes path segments and branches without leaking contents', () => {
    const url = getGitHubFileUrl('src/assets/geojson/spots/my place.json', 'edit', 'feature branch');
    assert.equal(url, 'https://github.com/HenryDeLange/DiazCrossBirdClub-Map/edit/feature%20branch/src/assets/geojson/spots/my%20place.json');
});

test('getRawGitHubUrl targets the raw main branch file', () => {
    assert.equal(
        getRawGitHubUrl(path),
        'https://raw.githubusercontent.com/HenryDeLange/DiazCrossBirdClub-Map/main/src/assets/geojson/spots/boknesLagoon.json'
    );
});

test('fetchGitHubGeoJsonFile returns parsed JSON for an allowlisted path', async () => {
    const collection = { type: 'FeatureCollection', features: [] };
    const fetched = [];
    const fetcher = async (url) => {
        fetched.push(url);
        return { ok: true, status: 200, json: async () => collection };
    };
    assert.deepEqual(await fetchGitHubGeoJsonFile(path, allowed, fetcher), collection);
    assert.deepEqual(fetched, [getRawGitHubUrl(path)]);
});

test('fetchGitHubGeoJsonFile rejects paths outside the allowlist without fetching', async () => {
    let called = false;
    const fetcher = async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; };
    await assert.rejects(
        () => fetchGitHubGeoJsonFile('src/assets/geojson/spots/not-listed.json', allowed, fetcher),
        /not available in this editor/
    );
    assert.equal(called, false);
});

test('fetchGitHubGeoJsonFile rejects HTTP errors', async () => {
    await assert.rejects(
        () => fetchGitHubGeoJsonFile(path, allowed, async () => ({ ok: false, status: 404, json: async () => ({}) })),
        /HTTP 404/
    );
});

test('fetchGitHubGeoJsonFile rejects network failures', async () => {
    await assert.rejects(
        () => fetchGitHubGeoJsonFile(path, allowed, async () => { throw new Error('offline'); }),
        /Unable to reach GitHub/
    );
});

test('fetchGitHubGeoJsonFile rejects invalid JSON responses', async () => {
    await assert.rejects(
        () => fetchGitHubGeoJsonFile(path, allowed, async () => ({
            ok: true,
            status: 200,
            json: async () => { throw new SyntaxError('Unexpected token'); }
        })),
        /not valid JSON/
    );
});

test('fetchGitHubGeoJsonFile rejects non-FeatureCollection JSON', async () => {
    await assert.rejects(
        () => fetchGitHubGeoJsonFile(path, allowed, async () => ({
            ok: true,
            status: 200,
            json: async () => ({ type: 'Feature', features: [] })
        })),
        /not a GeoJSON FeatureCollection/
    );
});
