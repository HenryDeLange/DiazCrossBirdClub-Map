import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOccurrenceLoadPlan, findNextLoadLeaf, fetchBatchSize, splitWindow } from '../src/map/controls/species/occurrenceWindows.ts';

const controller = new AbortController();

// A fake GBIF count probe: counts maps `start,end` keys to record counts.
function makeProbe(counts, calls) {
    return async (_controller, options) => {
        calls.push(options.eventDate);
        return { results: [], count: counts.get(options.eventDate) ?? 0, endOfRecords: true };
    };
}

function yearWindow(year) {
    return `${year}-01-01,${year}-12-31`;
}

test('single-window fast path: total at or below the batch size loads the whole range in one leaf without probing years', async () => {
    const calls = [];
    const plan = createOccurrenceLoadPlan(200);
    const leaf = await findNextLoadLeaf(controller, plan, makeProbe(new Map(), calls), 2026);
    assert.deepEqual(leaf, { start: '1970-01-01', end: '2031-12-31', count: 200 });
    assert.equal(calls.length, 0);
    assert.equal(await findNextLoadLeaf(controller, plan, makeProbe(new Map(), calls), 2026), null);
    assert.equal(calls.length, 0);
    assert.ok(plan.probedWindows.has(yearWindow(2026)));
});

test('single-window fast path also applies at exactly the batch size', async () => {
    const plan = createOccurrenceLoadPlan(fetchBatchSize);
    const leaf = await findNextLoadLeaf(controller, plan, makeProbe(new Map(), []), 2026);
    assert.equal(leaf?.start, '1970-01-01');
    assert.equal(leaf?.count, fetchBatchSize);
});

test('merges adjacent years while the cumulative count stays within one batch', async () => {
    const counts = new Map([
        [yearWindow(2031), 0], [yearWindow(2030), 0], [yearWindow(2029), 0],
        [yearWindow(2028), 0], [yearWindow(2027), 0], [yearWindow(2026), 100], [yearWindow(2025), 120],
        [yearWindow(2024), 80], [yearWindow(2023), 50],
    ]);
    const calls = [];
    const plan = createOccurrenceLoadPlan(350);
    const leaf = await findNextLoadLeaf(controller, plan, makeProbe(counts, calls), 2026);
    assert.deepEqual(leaf, { start: '2024-01-01', end: '2026-12-31', count: 300 });
    // One probe per year, and only the years the merge actually touched.
    assert.equal(calls.length, 9);
});

test('stops merging when the next year would exceed the batch size and does not re-fetch the head year', async () => {
    const counts = new Map([
        [yearWindow(2026), 250], [yearWindow(2025), 60], [yearWindow(2024), 10],
    ]);
    const plan = createOccurrenceLoadPlan(320);
    const first = await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026);
    assert.deepEqual(first, { start: '2026-01-01', end: '2026-12-31', count: 250 });
    // 2025 was probed during the merge attempt and stays cached; the next
    // call merges it with 2024 without a second probe of 2026.
    const calls = [];
    const second = await findNextLoadLeaf(controller, plan, makeProbe(counts, calls), 2026);
    assert.ok(!calls.includes(yearWindow(2026)));
    assert.deepEqual(second, { start: '2024-01-01', end: '2025-12-31', count: 70 });
});

test('stops merging at an empty year and leaves older years for later calls', async () => {
    const counts = new Map([
        [yearWindow(2026), 40], [yearWindow(2025), 0], [yearWindow(2024), 30],
        [yearWindow(2023), 0], [yearWindow(2022), 290], [yearWindow(2021), 0],
    ]);
    const plan = createOccurrenceLoadPlan(360);
    assert.deepEqual(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026),
        { start: '2026-01-01', end: '2026-12-31', count: 40 });
    assert.deepEqual(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026),
        { start: '2024-01-01', end: '2024-12-31', count: 30 });
    assert.deepEqual(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026),
        { start: '2022-01-01', end: '2022-12-31', count: 290 });
    assert.equal(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026), null);
});

test('a dense year splits by month and drains newest-first without loss', async () => {
    const counts = new Map([
        [yearWindow(2026), 400],
        ['2026-12-01,2026-12-31', 200],
        ['2026-11-01,2026-11-30', 100],
        ['2026-10-01,2026-10-31', 50],
        ['2026-09-01,2026-09-30', 50],
    ]);
    const plan = createOccurrenceLoadPlan(400);
    const first = await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026);
    assert.deepEqual(first, { start: '2026-12-01', end: '2026-12-31', count: 200 });
    assert.deepEqual(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026),
        { start: '2026-11-01', end: '2026-11-30', count: 100 });
    // The remaining months total 100 and the planner must still surface them.
    assert.deepEqual(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026),
        { start: '2026-10-01', end: '2026-10-31', count: 50 });
    assert.deepEqual(await findNextLoadLeaf(controller, plan, makeProbe(counts, []), 2026),
        { start: '2026-09-01', end: '2026-09-30', count: 50 });
});

test('splitWindow partitions ranges and returns null for a single day', () => {
    const parts = splitWindow('2026-02-15', '2026-04-02');
    assert.deepEqual(parts, [
        { start: '2026-04-01', end: '2026-04-02', count: 0 },
        { start: '2026-03-01', end: '2026-03-31', count: 0 },
        { start: '2026-02-15', end: '2026-02-28', count: 0 },
    ]);
    assert.equal(splitWindow('2026-01-01', '2026-01-01'), null);
    const daily = splitWindow('2026-01-01', '2026-01-03');
    assert.deepEqual(daily.map((part) => part.start), ['2026-01-03', '2026-01-02', '2026-01-01']);
});
