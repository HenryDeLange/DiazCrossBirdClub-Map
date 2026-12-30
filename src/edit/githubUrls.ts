import type { FeatureCollection, Geometry } from 'geojson';
import type { FeatureProps } from '../map/geojson/types';

export const repositoryOwner = 'HenryDeLange';
export const repositoryName = 'DiazCrossBirdClub-Map';
export const defaultBranch = 'main';

export type GeoCollection = FeatureCollection<Geometry, FeatureProps>;

export type GitHubFetcher = (url: string) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
}>;

export function getGitHubFileUrl(path: string, action: 'edit' | 'new' | 'delete', branch = defaultBranch): string {
    const targetPath = action === 'new' ? path.slice(0, path.lastIndexOf('/')) : path;
    const encodedBranch = encodeURIComponent(branch);
    const encodedPath = targetPath.split('/').map(encodeURIComponent).join('/');
    return `https://github.com/${repositoryOwner}/${repositoryName}/${action}/${encodedBranch}/${encodedPath}`;
}

export function getRawGitHubUrl(path: string, branch = defaultBranch): string {
    const encodedBranch = encodeURIComponent(branch);
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    return `https://raw.githubusercontent.com/${repositoryOwner}/${repositoryName}/${encodedBranch}/${encodedPath}`;
}

export async function fetchGitHubGeoJsonFile(
    path: string,
    allowedPaths: readonly string[],
    fetcher: GitHubFetcher = globalThis.fetch as GitHubFetcher
): Promise<GeoCollection> {
    if (!allowedPaths.includes(path)) {
        throw new Error(`GeoJSON file is not available in this editor: ${path}`);
    }
    if (typeof fetcher !== 'function') {
        throw new Error('Network access is unavailable, so the GeoJSON file could not be loaded from GitHub.');
    }
    let response: Awaited<ReturnType<GitHubFetcher>>;
    try {
        response = await fetcher(getRawGitHubUrl(path));
    } catch {
        throw new Error(`Unable to reach GitHub to load ${path}. Check the connection and try again.`);
    }
    if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status} while loading ${path}.`);
    }
    let parsed: unknown;
    try {
        parsed = await response.json();
    } catch {
        throw new Error(`The response for ${path} was not valid JSON.`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)
        || (parsed as { type?: unknown }).type !== 'FeatureCollection'
        || !Array.isArray((parsed as { features?: unknown }).features)) {
        throw new Error(`The response for ${path} was not a GeoJSON FeatureCollection.`);
    }
    return parsed as GeoCollection;
}
