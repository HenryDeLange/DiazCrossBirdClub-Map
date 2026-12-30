import { calendarDateOrdinal, formatDateAndCoordinatesForClipboard, getLocalCalendarDateParts, getZonedCalendarDateParts, getZonedDateTime, isValidDateInput, type Coordinates } from '../components/dateLocationUtils';
import { getWeightedTideLevel, type TidePrediction, type WeightedTideExtreme } from './tideData';
import type { CurrentTideStatus, WaveChartPoint, WaveChartTick } from './tidesTypes';

const CHART_LEFT = 20;
const CHART_WIDTH = 960;
const CHART_HEIGHT = 150;
const CHART_TOP = 48;
const MINUTES_PER_DAY = 24 * 60;
const tideTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const tideClipboardTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const dateInputFormatters = new Map<string, Intl.DateTimeFormat>();
const minutesOfDayFormatters = new Map<string, Intl.DateTimeFormat>();

function getCachedTimeZoneFormatter(cache: Map<string, Intl.DateTimeFormat>, timeZone: string, locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    let formatter = cache.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone });
        cache.set(timeZone, formatter);
    }

    return formatter;
}

export function formatDateInput(date: Date, timeZone?: string): string {
    if (timeZone) {
        const parts = getCachedTimeZoneFormatter(dateInputFormatters, timeZone, 'en-US', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).formatToParts(date);
        const year = parts.find((part) => part.type === 'year')?.value;
        const month = parts.find((part) => part.type === 'month')?.value;
        const day = parts.find((part) => part.type === 'day')?.value;
        if (!year || !month || !day) {
            throw new Error(`Could not format tide date in time zone ${timeZone}`);
        }

        return `${year}-${month}-${day}`;
    }

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function getTideSelectedDate(value: string): Date | null {
    if (!isValidDateInput(value)) {
        return null;
    }

    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? null : date;
}

export function formatTideTime(value: Date, timeZone: string): string {
    return getCachedTimeZoneFormatter(tideTimeFormatters, timeZone, undefined, { hour: 'numeric', minute: '2-digit' }).format(value);
}

export function formatTideClipboardTime(value: Date, timeZone: string): string {
    return getCachedTimeZoneFormatter(tideClipboardTimeFormatters, timeZone, undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(value);
}

export function formatDistance(distance: number | undefined): string {
    if (typeof distance !== 'number' || !Number.isFinite(distance)) {
        return '';
    }

    return distance < 1 ? `${Math.round(distance * 1000)} m away` : `${Math.round(distance)} km away`;
}

export function sortByStationDistance(left: TidePrediction, right: TidePrediction): number {
    return getDistanceSortValue(left.station.distance) - getDistanceSortValue(right.station.distance);
}

export function formatLevel(level: number): string {
    return level.toFixed(2);
}

export function formatCurrentTideSummary(currentTide: CurrentTideStatus, now: Date, dateValue: string, coordinates: Coordinates): string {
    const formatRow = (label: string, time: string, level: number, tideType: string) => {
        return `${label.padEnd(9)}  ${time}  ->  ${formatLevel(level)} m  (${tideType})`;
    };
    const rows = [
        formatDateAndCoordinatesForClipboard(dateValue, coordinates, 1),
        '',
        formatRow('At Time', formatTideClipboardTime(now, currentTide.timeZone), currentTide.level, currentTide.incoming ? 'incoming' : 'outgoing'),
        formatRow('Next', formatTideClipboardTime(currentTide.nextTide.time, currentTide.nextTide.timeZone), currentTide.nextTide.level, currentTide.nextTide.high ? 'high' : 'low')
    ];

    if (currentTide.followingTide) {
        const followingTide = currentTide.followingTide;
        rows.push(formatRow('Following', formatTideClipboardTime(followingTide.time, followingTide.timeZone), followingTide.level, followingTide.high ? 'high' : 'low'));
    }

    return rows.join('\n');
}

export function getCurrentTideStatus(predictions: TidePrediction[], extremes: WeightedTideExtreme[], selectedDate: Date | null, now: Date): CurrentTideStatus | null {
    const timeZone = extremes[0]?.timeZone ?? predictions[0]?.station.timezone;
    if (!selectedDate || !timeZone) {
        return null;
    }

    const selectedParts = getLocalCalendarDateParts(selectedDate);
    const currentParts = getZonedCalendarDateParts(now, timeZone);
    if (selectedParts.year !== currentParts.year
        || selectedParts.month !== currentParts.month
        || selectedParts.day !== currentParts.day) {
        return null;
    }

    // Anchor on `now` so the calendar date is derived in the station
    // timezone (the day containing the current station-local time).
    const minutesOfDay = getMinutesOfDayInTimeZone(now, timeZone);
    const statusTime = getDateAtTimeInTimeZone(now, timeZone, Math.floor(minutesOfDay / 60), minutesOfDay % 60);
    statusTime.setSeconds(now.getSeconds(), now.getMilliseconds());
    const currentLevel = getWeightedTideLevel(predictions, statusTime);
    const futureExtremes = extremes.filter((extreme) => extreme.time.getTime() > statusTime.getTime());
    const nextExtreme = futureExtremes[0];
    const followingTide = futureExtremes[1] ?? null;
    if (!currentLevel || !nextExtreme) {
        return null;
    }

    return {
        ...currentLevel,
        incoming: nextExtreme.high,
        nextTide: nextExtreme,
        followingTide
    };
}

export function getWaveChartPoints(extremes: WeightedTideExtreme[], date: Date, scaleExtremes: WeightedTideExtreme[] = extremes, timeZone: string = extremes[0]?.timeZone ?? 'UTC'): WaveChartPoint[] {
    const levels = scaleExtremes.map((extreme) => extreme.level);
    const minimumLevel = Math.min(...levels);
    const maximumLevel = Math.max(...levels);
    const levelPadding = Math.max((maximumLevel - minimumLevel) * 0.16, 0.1);
    const chartMinimum = minimumLevel - levelPadding;
    const chartMaximum = maximumLevel + levelPadding;
    const selectedOrdinal = calendarDateOrdinal(getLocalCalendarDateParts(date));

    return extremes.map((extreme) => ({
        // Station-local wall-clock minutes from the selected date's
        // midnight, so DST transitions (23/25-hour days) do not skew
        // points relative to the fixed 24-hour ticks and marker.
        x: CHART_LEFT + (wallMinutesFromSelectedDate(extreme.time, timeZone, selectedOrdinal) / MINUTES_PER_DAY) * CHART_WIDTH,
        y: CHART_TOP + ((chartMaximum - extreme.level) / (chartMaximum - chartMinimum)) * CHART_HEIGHT,
        extreme
    }));
}

export function getWaveChartTicks(date: Date, timeZone: string): WaveChartTick[] {
    const selectedParts = getLocalCalendarDateParts(date);

    return [0, 12, 24].map((hours) => ({
        x: CHART_LEFT + (hours / 24) * CHART_WIDTH,
        label: hours === 24 ? '24:00' : formatAxisTime(getZonedDateTime(selectedParts, hours, 0, 0, timeZone), timeZone)
    }));
}

function wallMinutesFromSelectedDate(value: Date, timeZone: string, selectedOrdinal: number): number {
    const parts = getZonedCalendarDateParts(value, timeZone);
    const dayOffset = calendarDateOrdinal(parts) - selectedOrdinal;
    return dayOffset * MINUTES_PER_DAY + getMinutesOfDayInTimeZone(value, timeZone) + value.getSeconds() / 60;
}

export function getCurrentTimePoint(points: WaveChartPoint[], timeZone: string, now: Date): { x: number; y: number } | null {
    const minutesOfDay = getMinutesOfDayInTimeZone(now, timeZone);
    const hours = Math.floor(minutesOfDay / 60);
    const minutes = minutesOfDay % 60;
    const x = CHART_LEFT + ((hours * 60 + minutes) / MINUTES_PER_DAY) * CHART_WIDTH;
    const nextIndex = points.findIndex((point) => point.x >= x);
    const previous = points[Math.max(nextIndex - 1, 0)];
    const next = points[nextIndex] ?? points.at(-1);

    if (!previous || !next || previous.x === next.x) {
        return { x, y: previous?.y ?? next?.y ?? CHART_TOP };
    }

    const progress = (x - previous.x) / (next.x - previous.x);
    return { x, y: previous.y + (next.y - previous.y) * progress };
}

export function getMinutesOfDayInTimeZone(value: Date, timeZone: string): number {
    const timeParts = getCachedTimeZoneFormatter(minutesOfDayFormatters, timeZone, 'en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(value);
    const hours = Number(timeParts.find((part) => part.type === 'hour')?.value ?? 0);
    const minutes = Number(timeParts.find((part) => part.type === 'minute')?.value ?? 0);
    return hours * 60 + minutes;
}

/**
 * Returns `hours:minutes` on the calendar date that `date` falls on in
 * `timeZone` (not the browser-local date). DST policy: ambiguous wall
 * times resolve to their earlier occurrence, and nonexistent wall times
 * (DST gaps) are shifted forward by the gap length.
 */
export function getDateAtTimeInTimeZone(date: Date, timeZone: string, hours: number, minutes: number): Date {
    return getZonedDateTime(getZonedCalendarDateParts(date, timeZone), hours, minutes, 0, timeZone);
}

export function getZonedDateTimeForSelectedDate(date: Date, timeZone: string, hours: number, minutes: number): Date {
    return getZonedDateTime(getLocalCalendarDateParts(date), hours, minutes, 0, timeZone);
}

export function createSmoothPath(points: WaveChartPoint[]): string {
    return points.reduce((path, point, index) => {
        if (index === 0) {
            return `M ${point.x} ${point.y}`;
        }

        const previousPoint = points[index - 1];
        const controlX = (previousPoint.x + point.x) / 2;
        return `${path} C ${controlX} ${previousPoint.y}, ${controlX} ${point.y}, ${point.x} ${point.y}`;
    }, '');
}

function getDistanceSortValue(distance: number | undefined): number {
    return typeof distance === 'number' && Number.isFinite(distance) ? distance : Number.POSITIVE_INFINITY;
}

function formatAxisTime(value: Date, timeZone: string): string {
    return new Intl.DateTimeFormat(undefined, { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
}
