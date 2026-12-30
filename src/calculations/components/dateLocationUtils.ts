export type Coordinates = {
    latitude: number;
    longitude: number;
}

export function roundCoordinate(value: number, precision: number): number {
    const multiplier = 10 ** precision;
    return Math.round(value * multiplier) / multiplier;
}

export function formatCoordinate(value: number, precision: number): string {
    return roundCoordinate(value, precision).toFixed(precision);
}

export function formatDateAndCoordinatesForClipboard(dateValue: string, coordinates: Coordinates, precision: number): string {
    const latitude = formatCoordinate(coordinates.latitude, precision);
    const longitude = formatCoordinate(coordinates.longitude, precision);
    const latitudeHemisphere = latitude.startsWith('-') ? 'S' : 'N';
    const longitudeHemisphere = longitude.startsWith('-') ? 'W' : 'E';
    const latitudeMagnitude = latitude.startsWith('-') ? latitude.slice(1) : latitude;
    const longitudeMagnitude = longitude.startsWith('-') ? longitude.slice(1) : longitude;

    return `${dateValue}\n${latitudeHemisphere} ${latitudeMagnitude} ${longitudeHemisphere} ${longitudeMagnitude}`;
}

export function getQueryCoordinates(): Coordinates | null {
    const params = new URLSearchParams(window.location.search);
    const latitudeValue = params.get('lat');
    const longitudeValue = params.get('lng');

    if (latitudeValue === null || longitudeValue === null) {
        return null;
    }

    const latitude = Number(latitudeValue);
    const longitude = Number(longitudeValue);
    return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180 ? { latitude, longitude } : null;
}

export function getQueryDate(): string | null {
    const value = new URLSearchParams(window.location.search).get('date');
    return value && isValidDateInput(value) ? value : null;
}

export function isValidDateInput(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) {
        return false;
    }

    const [year, month, day] = value.split('-').map(Number);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function getSelectedDate(value: string): Date {
    const date = value ? new Date(`${value}T12:00:00`) : new Date();
    return isValidDate(date) ? date : new Date();
}

export type CalendarDateParts = {
    year: number;
    month: number;
    day: number;
};

const zonedDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function getZonedDateTimeFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = zonedDateTimeFormatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        });
        zonedDateTimeFormatters.set(timeZone, formatter);
    }
    return formatter;
}

function zonedParts(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
    const parts = getZonedDateTimeFormatter(timeZone).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value ?? 0);
    return { year: part('year'), month: part('month'), day: part('day'), hour: part('hour'), minute: part('minute'), second: part('second') };
}

export function getLocalCalendarDateParts(date: Date): CalendarDateParts {
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

export function getZonedCalendarDateParts(date: Date, timeZone: string): CalendarDateParts {
    const { year, month, day } = zonedParts(date, timeZone);
    return { year, month, day };
}

export function shiftCalendarDateParts(parts: CalendarDateParts, days: number): CalendarDateParts {
    const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
    return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

export function calendarDateOrdinal(parts: CalendarDateParts): number {
    return Math.round(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
}

/**
 * Resolves a wall-clock time in `timeZone` to an absolute instant.
 * DST policy: an ambiguous (repeated) wall time resolves to its earlier
 * occurrence; a nonexistent wall time (spring-forward gap) is shifted
 * forward by the gap length to the next valid wall time.
 */
export function getZonedDateTime(parts: CalendarDateParts, hours: number, minutes: number, seconds: number, timeZone: string): Date {
    const target = Date.UTC(parts.year, parts.month - 1, parts.day, hours, minutes, seconds);
    let guess = target;
    let afterGapCandidate: number | null = null;

    for (let iteration = 0; iteration < 4; iteration += 1) {
        const represented = zonedParts(new Date(guess), timeZone);
        const representedTime = Date.UTC(represented.year, represented.month - 1, represented.day, represented.hour, represented.minute, represented.second);
        if (representedTime === target) {
            break;
        }
        if (representedTime > target && (afterGapCandidate === null || guess < afterGapCandidate)) {
            afterGapCandidate = guess;
        }
        guess += target - representedTime;
    }

    const represented = zonedParts(new Date(guess), timeZone);
    if (Date.UTC(represented.year, represented.month - 1, represented.day, represented.hour, represented.minute, represented.second) !== target) {
        // Wall time fell in a DST gap: use the first valid time after the gap.
        if (afterGapCandidate !== null) {
            guess = afterGapCandidate;
        }
    }
    else {
        // Ambiguous wall time: prefer the earlier occurrence.
        for (const step of [3600000, 1800000]) {
            const earlier = zonedParts(new Date(guess - step), timeZone);
            if (Date.UTC(earlier.year, earlier.month - 1, earlier.day, earlier.hour, earlier.minute, earlier.second) === target) {
                guess -= step;
                break;
            }
        }
    }

    return new Date(guess);
}

export function getZonedDayInterval(parts: CalendarDateParts, timeZone: string): { start: Date; end: Date } {
    return {
        start: getZonedDateTime(parts, 0, 0, 0, timeZone),
        end: getZonedDateTime(shiftCalendarDateParts(parts, 1), 0, 0, 0, timeZone)
    };
}

function isValidDate(value: Date): boolean {
    return !Number.isNaN(value.getTime());
}