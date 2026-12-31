import { fileExistsOnGitHub, type GeoCollection } from './githubUrls';

export { defaultBranch, getGitHubFileUrl, getRawGitHubUrl, repositoryName, repositoryOwner } from './githubUrls';

type LocationType = 'outings' | 'routes' | 'points' | 'spots';

export type GitHubGeoJsonFile = {
    name: string;
    path: string;
    type: LocationType;
}

// Same eager glob the map uses, so the editor opens the identical bundled
// copy instead of fetching the file from GitHub on every open.
const geoJsonModules = import.meta.glob<GeoCollection>('../assets/geojson/**/*.json', {
    eager: true,
    import: 'default'
});

const bundledFiles = Object.entries(geoJsonModules).map(([modulePath, collection]) => {
    const path = modulePath.replace('../assets/geojson/', 'src/assets/geojson/');
    const type = path.split('/')[3] as LocationType;
    return { name: path.split('/').at(-1) ?? '', path, type, collection };
});

export function getGeoJsonFiles(): GitHubGeoJsonFile[] {
    return [...bundledFiles]
        .sort((left, right) => left.path.localeCompare(right.path))
        .map(({ name, path, type }) => ({ name, path, type }));
}

export function getGeoJsonFile(path: string): GeoCollection {
    const file = bundledFiles.find((candidate) => candidate.path === path);
    if (!file) {
        throw new Error(`GeoJSON file is not available in this editor: ${path}`);
    }
    return file.collection;
}

const allowedPaths = bundledFiles.map((file) => file.path);

export async function isNewOnGitHub(path: string): Promise<boolean> {
    return !(await fileExistsOnGitHub(path, allowedPaths));
}
