import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    fileExistsOnGitHub,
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

test('fileExistsOnGitHub HEADs the raw main file for an allowlisted path', async () => {
    const calls = [];
    const fetcher = async (url, init) => {
        calls.push([url, init]);
        return { ok: true, status: 200 };
    };
    assert.equal(await fileExistsOnGitHub(path, allowed, fetcher), true);
    assert.deepEqual(calls, [[getRawGitHubUrl(path), { method: 'HEAD', cache: 'no-store' }]]);
});

test('fileExistsOnGitHub is false for HTTP errors and network failures', async () => {
    assert.equal(await fileExistsOnGitHub(path, allowed, async () => ({ ok: false, status: 404 })), false);
    assert.equal(await fileExistsOnGitHub(path, allowed, async () => { throw new Error('offline'); }), false);
});

test('fileExistsOnGitHub is false without fetching for paths outside the allowlist', async () => {
    let called = false;
    assert.equal(await fileExistsOnGitHub('src/assets/geojson/spots/not-listed.json', allowed, async () => {
        called = true;
        return { ok: true, status: 200 };
    }), false);
    assert.equal(called, false);
});
