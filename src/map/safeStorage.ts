export type MapCenter = {
    lat: number;
    lng: number;
};

function getStorage(): Storage | null {
    if (typeof window === 'undefined') {
        return null;
    }

    try {
        return window.localStorage;
    }
    catch {
        return null;
    }
}

export function safeGetItem(key: string): string | null {
    const storage = getStorage();
    if (!storage) {
        return null;
    }

    try {
        return storage.getItem(key);
    }
    catch {
        return null;
    }
}

export function safeSetItem(key: string, value: string): void {
    const storage = getStorage();
    if (!storage) {
        return;
    }

    try {
        storage.setItem(key, value);
    }
    catch {
        // Storage may be unavailable or full; persistence is best-effort.
    }
}

export function safeGetJson<T>(key: string): T | null {
    const raw = safeGetItem(key);
    if (!raw) {
        return null;
    }

    try {
        return JSON.parse(raw) as T;
    }
    catch {
        return null;
    }
}

export function safeSetJson(key: string, value: unknown): void {
    try {
        safeSetItem(key, JSON.stringify(value));
    }
    catch {
        // Serialization failures must not interrupt map interaction.
    }
}

export function clampMapCenter(center: MapCenter): MapCenter {
    return {
        lat: Math.min(90, Math.max(-90, center.lat)),
        lng: Math.min(180, Math.max(-180, center.lng))
    };
}
