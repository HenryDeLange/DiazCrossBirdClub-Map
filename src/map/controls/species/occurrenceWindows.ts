export const fetchBatchSize = 300;
export const earliestYear = 1970;
export const futureYearCount = 5;

export type DateWindow = {
    start: string;
    end: string;
    count: number;
};

export type OccurrencePageFetcher = (
    controller: AbortController,
    options: { eventDate?: string; limit: number; offset: number }
) => Promise<{ results?: unknown[]; count?: number; endOfRecords?: boolean }>;

export type OccurrenceLoadPlan = {
    total: number | null;
    seenKeys: Set<number>;
    probedWindows: Set<string>;
    nextLeaf: DateWindow | null;
    pendingWindows: DateWindow[];
    undatedScanned: boolean;
    singleWindow: boolean;
    windowCounts: Map<string, number>;
};

export function createOccurrenceLoadPlan(total: number | null): OccurrenceLoadPlan {
    return {
        total,
        seenKeys: new Set(),
        probedWindows: new Set(),
        nextLeaf: null,
        pendingWindows: [],
        undatedScanned: false,
        singleWindow: false,
        windowCounts: new Map()
    };
}

// GBIF ignores sort parameters, so occurrences are fetched in descending
// date windows and each window is sorted locally before appending. Existing
// entries are never re-sorted, keeping already-visible rows in place.
export async function findNextLoadLeaf(
    controller: AbortController,
    plan: OccurrenceLoadPlan,
    fetchOccurrencePage: OccurrencePageFetcher,
    currentYear: number = new Date().getUTCFullYear()
): Promise<DateWindow | null> {
    while (!controller.signal.aborted) {
        // Finish sub-windows queued by an earlier split before moving on to
        // older years, so no part of a split window is ever skipped.
        while (plan.pendingWindows.length > 0) {
            // Peek rather than shift: if probing or refining throws, the
            // window stays at the head of the queue so a retry resumes it.
            const next = plan.pendingWindows[0];
            if (!next) {
                break;
            }
            const count = await probeWindowCount(controller, fetchOccurrencePage, plan, next.start, next.end);
            if (controller.signal.aborted) {
                return null;
            }
            if (count === 0) {
                plan.pendingWindows.shift();
                continue;
            }
            const pendingLengthBeforeRefine = plan.pendingWindows.length;
            const leaf = await refineWindow(controller, fetchOccurrencePage, plan, next.start, next.end, count);
            if (controller.signal.aborted) {
                return null;
            }
            plan.pendingWindows.shift();
            // refineWindow appended the window's older sub-windows at the
            // end of the queue; move them ahead of the older windows that
            // were already queued so newest-first order is preserved.
            const appended = plan.pendingWindows.splice(pendingLengthBeforeRefine - 1);
            plan.pendingWindows.unshift(...appended);
            if (leaf) {
                return leaf;
            }
        }
        // When the whole search holds at most one batch, the per-year
        // probing below is pointless: one window spanning the range covers
        // every dated record, and the caller then moves straight to the
        // undated scan.
        if (plan.total !== null && plan.total <= fetchBatchSize && !plan.singleWindow) {
            plan.singleWindow = true;
            // The window covers every year in range, so mark them all
            // probed: the next call skips the year loop and goes straight
            // to the undated scan instead of re-fetching covered years.
            for (let year = currentYear + futureYearCount; year >= earliestYear; year -= 1) {
                plan.probedWindows.add(`${year}-01-01,${year}-12-31`);
            }
            return { start: `${earliestYear}-01-01`, end: `${currentYear + futureYearCount}-12-31`, count: plan.total };
        }
        let foundCandidate = false;
        for (let year = currentYear + futureYearCount; year >= earliestYear; year -= 1) {
            const start = `${year}-01-01`;
            const end = `${year}-12-31`;
            const key = `${start},${end}`;
            if (plan.probedWindows.has(key)) {
                continue;
            }
            const count = await probeWindowCount(controller, fetchOccurrencePage, plan, start, end);
            if (controller.signal.aborted) {
                return null;
            }
            if (count === 0) {
                // Remember empty years so retries do not re-probe them;
                // refineWindow would return null for them anyway.
                plan.probedWindows.add(key);
                continue;
            }
            foundCandidate = true;
            // Widen the window backwards over neighbouring years while the
            // cumulative total still fits in a single batch: probing by
            // year already paid for the counts, so this turns e.g. five
            // separate year fetches into one window fetch.
            let merged: DateWindow | null = null;
            let mergedCount = count;
            for (let olderYear = year - 1; olderYear >= earliestYear; olderYear -= 1) {
                const olderStart = `${olderYear}-01-01`;
                const olderEnd = `${olderYear}-12-31`;
                const olderKey = `${olderStart},${olderEnd}`;
                if (plan.probedWindows.has(olderKey)) {
                    break;
                }
                const olderCount = await probeWindowCount(controller, fetchOccurrencePage, plan, olderStart, olderEnd);
                if (controller.signal.aborted) {
                    return null;
                }
                if (olderCount === 0) {
                    // Definitely empty; safe to remember so later calls
                    // skip straight past it.
                    plan.probedWindows.add(olderKey);
                    break;
                }
                if (mergedCount + olderCount > fetchBatchSize) {
                    // Leave it unmarked: the next call must still surface
                    // this year (probe is a cache hit, no extra request).
                    break;
                }
                plan.probedWindows.add(olderKey);
                mergedCount += olderCount;
                merged = { start: olderStart, end, count: mergedCount };
            }
            if (merged) {
                // The merged window covers the head year too, so mark it
                // probed; otherwise the next call re-derives it and fetches
                // its records a second time.
                plan.probedWindows.add(key);
                return merged;
            }
            const leaf = await refineWindow(controller, fetchOccurrencePage, plan, start, end, count);
            if (controller.signal.aborted) {
                return null;
            }
            // Mark the year only once its probe and refinement completed; if
            // a request threw, a retry must be able to probe it again.
            plan.probedWindows.add(key);
            if (leaf) {
                return leaf;
            }
            break;
        }
        if (!foundCandidate) {
            return null;
        }
    }
    return null;
}

async function refineWindow(
    controller: AbortController,
    fetchOccurrencePage: OccurrencePageFetcher,
    plan: OccurrenceLoadPlan,
    start: string,
    end: string,
    count: number
): Promise<DateWindow | null> {
    if (count <= fetchBatchSize) {
        return { start, end, count };
    }
    const parts = splitWindow(start, end);
    if (parts === null) {
        return { start, end, count };
    }
    const first = parts[0];
    if (!first) {
        return null;
    }
    const firstCount = await probeWindowCount(controller, fetchOccurrencePage, plan, first.start, first.end);
    if (controller.signal.aborted) {
        return null;
    }
    const leaf = firstCount === 0
        ? null
        : await refineWindow(controller, fetchOccurrencePage, plan, first.start, first.end, firstCount);
    // Queue the remaining (older) parts only after the newest part has been
    // fully resolved, so sub-windows queued by the recursion stay ahead of
    // them in the queue.
    plan.pendingWindows.push(...parts.slice(1));
    return leaf;
}

async function probeWindowCount(
    controller: AbortController,
    fetchOccurrencePage: OccurrencePageFetcher,
    plan: OccurrenceLoadPlan,
    start: string,
    end: string
): Promise<number> {
    const key = `${start},${end}`;
    const cached = plan.windowCounts.get(key);
    if (cached !== undefined) {
        return cached;
    }
    const page = await fetchOccurrencePage(controller, { eventDate: key, limit: 0, offset: 0 });
    const count = page.count ?? 0;
    plan.windowCounts.set(key, count);
    return count;
}

export function splitWindow(start: string, end: string): DateWindow[] | null {
    const startParts = start.split('-').map(Number);
    const endParts = end.split('-').map(Number);
    if (startParts.length !== 3 || endParts.length !== 3) {
        return null;
    }
    const [startYear, startMonth, startDay] = startParts as [number, number, number];
    const [endYear, endMonth, endDay] = endParts as [number, number, number];
    if (startYear === endYear && startMonth === endMonth && startDay === endDay) {
        return null;
    }
    const parts: DateWindow[] = [];
    if (startYear === endYear && startMonth === endMonth) {
        for (let day = startDay; day <= endDay; day += 1) {
            const date = formatDate(startYear, startMonth, day);
            parts.push({ start: date, end: date, count: 0 });
        }
        return parts.reverse();
    }
    if (startYear === endYear && startMonth < endMonth) {
        parts.push({
            start: formatDate(startYear, startMonth, startDay),
            end: formatDate(startYear, startMonth, daysInMonth(startYear, startMonth)),
            count: 0
        });
        for (let month = startMonth + 1; month < endMonth; month += 1) {
            parts.push({
                start: formatDate(startYear, month, 1),
                end: formatDate(startYear, month, daysInMonth(startYear, month)),
                count: 0
            });
        }
        parts.push({
            start: formatDate(startYear, endMonth, 1),
            end: formatDate(startYear, endMonth, endDay),
            count: 0
        });
        return parts.reverse();
    }
    if (startYear < endYear) {
        parts.push({
            start,
            end: formatDate(startYear, 12, 31),
            count: 0
        });
        for (let year = startYear + 1; year < endYear; year += 1) {
            parts.push({
                start: formatDate(year, 1, 1),
                end: formatDate(year, 12, 31),
                count: 0
            });
        }
        parts.push({
            start: formatDate(endYear, 1, 1),
            end,
            count: 0
        });
        return parts.reverse();
    }
    return null;
}

function formatDate(year: number, month: number, day: number): string {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
