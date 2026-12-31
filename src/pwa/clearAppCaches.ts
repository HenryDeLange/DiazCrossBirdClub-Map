export type StorageEntryInfo = {
    key: string;
    bytes: number;
}

export type StorageInfo = {
    entries: StorageEntryInfo[];
    bytes: number;
}

export type CacheBucketInfo = {
    name: string;
    entries: number;
    bytes: number;
    unknownEntries: number;
}

export type AppStorageInfo = {
    cacheBuckets: CacheBucketInfo[];
    localStorage: StorageInfo;
    estimatedBytes: number | null;
}

export type AppStorageClearResult = {
    deletedCacheCount: number;
    clearedLocalStorageEntries: number;
}

export async function getAppStorageInfo(): Promise<AppStorageInfo> {
    if (typeof window === 'undefined') {
        throw new Error('App storage is not available outside a browser.');
    }

    const cacheBuckets = await getCacheBuckets();
    const localStorage = getLocalStorage();

    return {
        cacheBuckets,
        localStorage: localStorage ? getStorageInfo(localStorage) : { entries: [], bytes: 0 },
        estimatedBytes: typeof navigator.storage?.estimate === 'function'
            ? (await navigator.storage.estimate()).usage ?? null
            : null
    };
}

export async function clearAppCaches(): Promise<AppStorageClearResult> {
    if (typeof window === 'undefined') {
        throw new Error('App storage is not available outside a browser.');
    }

    const cacheNames = 'caches' in window ? await window.caches.keys() : [];
    const deletionResults = await Promise.all(cacheNames.map((cacheName) => window.caches.delete(cacheName)));
    const localStorage = getLocalStorage();
    const clearedLocalStorageEntries = localStorage ? clearStorage(localStorage) : 0;

    return {
        deletedCacheCount: deletionResults.filter(Boolean).length,
        clearedLocalStorageEntries
    };
}

async function getCacheBucketInfo(name: string): Promise<CacheBucketInfo> {
    const cache = await window.caches.open(name);
    const requests = await cache.keys();

    return {
        name,
        entries: requests.length,
        bytes: 0,
        unknownEntries: requests.length
    };
}

async function getCacheBuckets(): Promise<CacheBucketInfo[]> {
    if (!('caches' in window)) {
        return [];
    }

    const cacheNames = (await window.caches.keys()).sort();
    return Promise.all(cacheNames.map(getCacheBucketInfo));
}

function getLocalStorage(): Storage | null {
    try {
        return window.localStorage;
    }
    catch {
        return null;
    }
}

function getStorageInfo(storage: Storage): StorageInfo {
    const entries: StorageEntryInfo[] = [];

    for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key === null) {
            continue;
        }

        const value = storage.getItem(key) ?? '';
        entries.push({
            key,
            bytes: new Blob([key, value]).size
        });
    }

    return {
        entries,
        bytes: entries.reduce((total, entry) => total + entry.bytes, 0)
    };
}

function clearStorage(storage: Storage): number {
    const entryCount = storage.length;
    storage.clear();
    return entryCount;
}