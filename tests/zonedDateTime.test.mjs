import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getZonedCalendarDateParts, getZonedDateTime, getZonedDayInterval, getLocalCalendarDateParts } from '../src/calculations/components/dateLocationUtils.ts';

test('zoned day interval spans 23 hours on a spring-forward day', () => {
    const { start, end } = getZonedDayInterval({ year: 2026, month: 3, day: 8 }, 'America/New_York');
    assert.equal(end.getTime() - start.getTime(), 23 * 60 * 60 * 1000);
});

test('zoned day interval spans 25 hours on a fall-back day', () => {
    const { start, end } = getZonedDayInterval({ year: 2026, month: 11, day: 1 }, 'America/New_York');
    assert.equal(end.getTime() - start.getTime(), 25 * 60 * 60 * 1000);
});

test('nonexistent DST wall time shifts forward past the gap', () => {
    const result = getZonedDateTime({ year: 2026, month: 3, day: 8 }, 2, 30, 0, 'America/New_York');
    assert.equal(getZonedCalendarDateParts(result, 'America/New_York').day, 8);
    assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(result), '03:30');
});

test('ambiguous DST wall time resolves to the earlier occurrence', () => {
    const result = getZonedDateTime({ year: 2026, month: 11, day: 1 }, 1, 30, 0, 'America/New_York');
    assert.equal(result.toISOString(), '2026-11-01T05:30:00.000Z');
});

test('zoned calendar parts differ from local-constructed parts across offsets', () => {
    const instant = new Date(Date.UTC(2026, 0, 1, 22, 0));
    assert.deepEqual(getZonedCalendarDateParts(instant, 'Pacific/Auckland'), { year: 2026, month: 1, day: 2 });
    assert.deepEqual(getZonedCalendarDateParts(instant, 'Pacific/Midway'), { year: 2026, month: 1, day: 1 });
    assert.deepEqual(getLocalCalendarDateParts(new Date(2026, 0, 1, 12, 0)), { year: 2026, month: 1, day: 1 });
});
