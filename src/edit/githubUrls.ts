import type { FeatureCollection, Geometry } from 'geojson';
import type { FeatureProps } from '../map/geojson/types';

export const repositoryOwner = 'HenryDeLange';
export const repositoryName = 'DiazCrossBirdClub-Map';
export const defaultBranch = 'main';

export type GeoCollection = FeatureCollection<Geometry | null, FeatureProps>;

export type GitHubFetcher = (url: string, init?: { method?: string; cache?: string }) => Promise<{
    ok: boolean;
    status: number;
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

// Only answers whether `path` exists on GitHub `main`, so the editor can pick
// the GitHub `edit` action for existing files and `new` for files that only
// exist in the local build. Loading always uses the bundled copy instead:
// it works offline and in dev, where a file may not be pushed yet.
// Unreachable network counts as "not confirmed existing" so handoff still
// works offline; a definite 404 means the file is new.
export async function fileExistsOnGitHub(
    path: string,
    allowedPaths: readonly string[],
    fetcher: GitHubFetcher = globalThis.fetch as GitHubFetcher
): Promise<boolean> {
    if (!allowedPaths.includes(path) || typeof fetcher !== 'function') {
        return false;
    }
    let response: Awaited<ReturnType<GitHubFetcher>>;
    try {
        response = await fetcher(getRawGitHubUrl(path), { method: 'HEAD', cache: 'no-store' });
    } catch {
        return false;
    }
    return response.ok;
}
