import { fetchGitHubGeoJsonFile, type GeoCollection } from './githubUrls';

export { defaultBranch, getGitHubFileUrl, getRawGitHubUrl, repositoryName, repositoryOwner } from './githubUrls';

type LocationType = 'outings' | 'routes' | 'points' | 'spots';

export type GitHubGeoJsonFile = {
    name: string;
    path: string;
    type: LocationType;
}

// Non-eager glob: only module paths are used, to build the allowlist of
// editable files. File contents are fetched from GitHub `main` on open.
const geoJsonModules = import.meta.glob('../assets/geojson/**/*.json');

const bundledFiles: GitHubGeoJsonFile[] = Object.keys(geoJsonModules).map((modulePath) => {
    const path = modulePath.replace('../assets/geojson/', 'src/assets/geojson/');
    const type = path.split('/')[3] as LocationType;
    return { name: path.split('/').at(-1) ?? '', path, type };
});

export function getGeoJsonFiles(): GitHubGeoJsonFile[] {
    return [...bundledFiles].sort((left, right) => left.path.localeCompare(right.path));
}

export async function getGeoJsonFile(path: string): Promise<GeoCollection> {
    // Only allowlisted paths are fetched. Network, HTTP, and JSON failures
    // surface as errors; there is no fallback to a bundled snapshot.
    return fetchGitHubGeoJsonFile(path, bundledFiles.map((file) => file.path));
}