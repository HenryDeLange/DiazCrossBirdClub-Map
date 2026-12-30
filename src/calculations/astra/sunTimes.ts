import * as SunCalc from 'suncalc';

export type TimelineSegment = {
    id: string;
    label: string;
    description: string;
    start: Date;
    end: Date;
    startMinutes: number;
    endMinutes: number;
    color: string;
}

export type AstronomyData = {
    sunTimes: SunCalc.SunTimes;
    moonTimes: SunCalc.MoonTimes;
    moonIllumination: SunCalc.MoonIllumination;
    twilightSegments: TimelineSegment[];
    birdingSegments: TimelineSegment[];
    moonSegment: TimelineSegment | null;
    date: Date;
    latitude: number;
    longitude: number;
}

const twilightPalette = {
    night: 'var(--astra-night)',
    midnight: 'var(--astra-midnight)',
    astronomical: '#38556b',
    nautical: '#4f8799',
    civil: '#6faeaa',
    dawn: '#e8a24b',
    morning: '#f3cf72',
    midday: '#f4e3a1',
    afternoon: '#d9a06b',
    evening: '#d96b4d'
};

const birdingPalette = {
    early: '#809f59',
    midMorning: '#719b61',
    midday: '#63966b',
    evening: '#447f7f'
};

export function getAstronomyData(date: Date, latitude: number, longitude: number): AstronomyData {
    const sunTimes = SunCalc.getTimes(date, latitude, longitude);
    const moonTimes = getMoonTimesForCurrentRise(date, latitude, longitude);
    const moonIllumination = SunCalc.getMoonIllumination(date);

    return {
        sunTimes,
        moonTimes,
        moonIllumination,
        twilightSegments: buildTwilightSegments(date, sunTimes, latitude, longitude),
        birdingSegments: buildBirdingSegments(date, sunTimes),
        moonSegment: buildMoonSegment(date, latitude, longitude),
        date,
        latitude,
        longitude
    };
}

function buildTwilightSegments(date: Date, sunTimes: SunCalc.SunTimes, latitude: number, longitude: number): TimelineSegment[] {
    const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    // Polar day/night: SunCalc omits sunrise/sunset (invalid dates) when the
    // sun never crosses the horizon. Branch explicitly instead of filtering
    // surviving boundaries into synthetic segments.
    if (!isValidDate(sunTimes.sunrise) || !isValidDate(sunTimes.sunset)) {
        const solarNoon = isValidDate(sunTimes.solarNoon) ? sunTimes.solarNoon : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
        const isPolarDay = SunCalc.getPosition(solarNoon, latitude, longitude).altitude > 0;
        if (isPolarDay) {
            return [createSegment(
                'polar-day',
                'Polar day',
                'The sun stays above the horizon all day. Daylight continues through the night.',
                dayStart,
                dayEnd,
                twilightPalette.midday,
                dayStart
            )];
        }
        return buildPolarNightSegments(dayStart, dayEnd, sunTimes);
    }
    const midnightWindow = getMidnightWindow(dayStart, dayEnd, sunTimes.nadir, sunTimes.nightEnd);
    const midnightStart = midnightWindow?.start ?? null;
    const timelineStart = midnightStart !== null && midnightStart < dayStart ? midnightStart : dayStart;
    const midnightStartsBeforeDay = timelineStart < dayStart;
    const timelineEnd = new Date(timelineStart);
    if (midnightStartsBeforeDay) {
        timelineEnd.setDate(timelineEnd.getDate() + 1);
    }
    else {
        timelineEnd.setTime(dayEnd.getTime());
    }
    const middayStart = getDayPercentageBoundary(sunTimes.sunrise, sunTimes.solarNoon, sunTimes.sunset, -0.08);
    const middayEnd = getDayPercentageBoundary(sunTimes.sunrise, sunTimes.solarNoon, sunTimes.sunset, 0.08);
    const boundaries = [
        ...(!midnightStartsBeforeDay ? [{ id: 'night-start', at: dayStart }] : []),
        { id: 'night-mid', at: midnightWindow?.start ?? null },
        { id: 'night-end', at: midnightWindow?.end ?? null },
        { id: 'twilight-dawn-astronomical', at: sunTimes.nightEnd },
        { id: 'twilight-dawn-nautical', at: sunTimes.nauticalDawn },
        { id: 'twilight-dawn-civil', at: sunTimes.dawn },
        { id: 'morning-golden-hour', at: sunTimes.sunrise },
        { id: 'morning', at: sunTimes.goldenHourEnd },
        { id: 'midday', at: middayStart },
        { id: 'afternoon', at: middayEnd },
        { id: 'evening-golden-hour', at: sunTimes.goldenHour },
        { id: 'twilight-dusk-civil', at: sunTimes.sunset },
        { id: 'twilight-dusk-nautical', at: sunTimes.dusk },
        { id: 'twilight-dusk-astronomical', at: sunTimes.nauticalDusk },
        { id: 'night-end', at: sunTimes.night },
        { id: 'day-end', at: timelineEnd }
    ]
        .filter((boundary): boundary is { id: string; at: Date } => isValidDate(boundary.at))
        .filter(({ at }) => at >= timelineStart && at <= timelineEnd)
        .sort((first, second) => first.at.getTime() - second.at.getTime());

    return boundaries.slice(0, -1).flatMap((boundary, index) => {
        const nextBoundary = boundaries[index + 1];
        const definition = getTwilightDefinition(boundary.id);

        if (!nextBoundary || !definition || nextBoundary.at <= boundary.at) {
            return [];
        }

        return [createSegment(
            `${boundary.id}-${index}`,
            definition.label,
            definition.description,
            boundary.at,
            nextBoundary.at,
            definition.color,
            dayStart
        )];
    });
}

// Polar night: the Sun never rises, so segments follow the twilight-only
// sequence in fixed dawn-to-dusk order instead of sorting surviving
// boundaries. A boundary is used only when it is a valid date inside the day
// and strictly after the previously kept boundary, so out-of-order or
// duplicated SunCalc times can never produce mislabelled segments. With no
// twilight boundaries at all this collapses to a single polar-night segment.
function buildPolarNightSegments(dayStart: Date, dayEnd: Date, sunTimes: SunCalc.SunTimes): TimelineSegment[] {
    const candidates: Array<{ id: string; at: Date | null | undefined; label: string; description: string; color: string }> = [
        { id: 'polar-night', at: dayStart, label: 'Polar night', description: 'The sun stays below the horizon all day. Darkness continues through the night.', color: twilightPalette.night },
        { id: 'polar-night-astro-dawn', at: sunTimes.nightEnd, label: 'Astronomical twilight', description: 'The faintest dawn glow is visible. The sun is still far below the horizon.', color: twilightPalette.astronomical },
        { id: 'polar-night-nautical-dawn', at: sunTimes.nauticalDawn, label: 'Nautical twilight', description: 'The horizon becomes visible and brighter stars begin to fade.', color: twilightPalette.nautical },
        { id: 'polar-night-civil-dawn', at: sunTimes.dawn, label: 'Civil twilight', description: 'The sun is just below the horizon before sunrise.', color: twilightPalette.civil },
        { id: 'polar-night-civil-dusk', at: sunTimes.dusk, label: 'Civil twilight', description: 'The sun is just below the horizon after sunset.', color: twilightPalette.civil },
        { id: 'polar-night-nautical-dusk', at: sunTimes.nauticalDusk, label: 'Nautical twilight', description: 'The horizon fades and the first stars become prominent.', color: twilightPalette.nautical },
        { id: 'polar-night-astro-dusk', at: sunTimes.night, label: 'Astronomical twilight', description: 'The faintest dusk glow is visible. The sun is already far below the horizon.', color: twilightPalette.astronomical }
    ];

    const boundaries = candidates.filter((candidate): candidate is typeof candidate & { at: Date } => isValidDate(candidate.at) && candidate.at >= dayStart && candidate.at < dayEnd);
    const ordered: typeof boundaries = [];
    for (const boundary of boundaries) {
        if (ordered.length === 0 || boundary.at > ordered[ordered.length - 1].at) {
            ordered.push(boundary);
        }
    }
    if (ordered.length === 0) {
        ordered.push({ id: 'polar-night', at: dayStart, label: 'Polar night', description: 'The sun stays below the horizon all day. Darkness continues through the night.', color: twilightPalette.night });
    }

    return ordered.flatMap((boundary, index) => {
        const next = index + 1 < ordered.length ? ordered[index + 1] : { at: dayEnd };
        return next.at > boundary.at
            ? [createSegment(`${boundary.id}-${index}`, boundary.label, boundary.description, boundary.at, next.at, boundary.color, dayStart)]
            : [];
    });
}

function buildBirdingSegments(date: Date, sunTimes: SunCalc.SunTimes): TimelineSegment[] {
    const sunrise = sunTimes.sunrise;
    const solarNoon = sunTimes.solarNoon;
    const sunset = sunTimes.sunset;

    if (!isValidDate(sunrise) || !isValidDate(solarNoon) || !isValidDate(sunset)) {
        return [];
    }

    const daylightMilliseconds = Math.max(sunset.getTime() - sunrise.getTime(), 60 * 60 * 1000);
    const daylightPoint = (fraction: number) => new Date(sunrise.getTime() + daylightMilliseconds * fraction);
    const morningCallStart = isValidDate(sunTimes.dawn) ? sunTimes.dawn : sunrise;
    const morningCallEnd = daylightPoint(0.12);
    const morningForageStart = morningCallEnd;
    const morningForageEnd = daylightPoint(0.22);
    const middayStart = new Date(solarNoon.getTime() - daylightMilliseconds * 0.06);
    const raptorThermalStart = daylightPoint(0.30);
    const raptorThermalEnd = middayStart;
    const eveningDustStart = isValidDate(sunTimes.dusk) ? sunTimes.dusk : sunset;
    const eveningDustEnd = isValidDate(sunTimes.night)
        ? new Date(sunTimes.night.getTime() + 15 * 60 * 1000)
        : new Date(sunset.getTime() + daylightMilliseconds * 0.24);
    const definitions = [
        {
            id: 'morning-call',
            label: 'Early bird calls',
            description: 'The dawn chorus and first feeding burst, often the most active period for songbirds.',
            start: morningCallStart,
            end: morningCallEnd,
            color: birdingPalette.early
        },
        {
            id: 'morning-forage',
            label: 'Morning forage',
            description: 'A focused feeding window as birds move between cover to find food before the heat builds.',
            start: morningForageStart,
            end: morningForageEnd,
            color: birdingPalette.midMorning
        },
        {
            id: 'raptor-thermals',
            label: 'Raptor thermals',
            description: 'Late-morning warming creates thermals that raptors use to begin soaring.',
            start: raptorThermalStart,
            end: raptorThermalEnd,
            color: birdingPalette.midday
        },
        {
            id: 'evening-dust',
            label: 'Evening owls',
            description: 'Evening twilight and the first quiet stretch of night, when owls begin moving and calling.',
            start: eveningDustStart,
            end: eveningDustEnd,
            color: birdingPalette.evening
        }
    ];

    return definitions
        .filter(({ start, end }) => end > start && end > new Date(date.getFullYear(), date.getMonth(), date.getDate()) && start < new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1))
        .map(({ id, label, description, start, end, color }) => createSegment(id, label, description, start, end, color));
}

function buildMoonSegment(date: Date, latitude: number, longitude: number): TimelineSegment | null {
    const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const currentTimes = SunCalc.getMoonTimes(date, latitude, longitude);

    if (currentTimes.alwaysDown) {
        return null;
    }

    if (currentTimes.alwaysUp) {
        return createSegment(
            'moonlight',
            'Moonlight',
            'The Moon is above the horizon. Nocturnal species may be easier to observe.',
            dayStart,
            dayEnd,
            '#8997a8'
        );
    }

    const moonTimes = getMoonTimesForCurrentRise(date, latitude, longitude);
    const rise = moonTimes.rise ?? null;
    const set = moonTimes.set ?? null;

    if (!rise && !set) {
        return null;
    }

    const start = rise ?? dayStart;
    const end = set ?? dayEnd;

    if (end <= start) {
        return null;
    }

    return createSegment(
        'moonlight',
        'Moonlight',
        'The Moon is above the horizon. Nocturnal species may be easier to observe.',
        start,
        end,
        '#8997a8',
        dayStart
    );
}

function getTwilightDefinition(id: string): { label: string; description: string; color: string } | null {
    const definitions: Record<string, { label: string; description: string; color: string }> = {
        'night-start': {
            label: 'Early night',
            description: 'The darkness of night has fallen, after sunset and before the solar-midnight.',
            color: twilightPalette.night
        },
        'night-mid': {
            label: 'Midnight',
            description: 'The local solar midnight.',
            color: twilightPalette.midnight
        },
        'night-end': {
            label: 'Late night',
            description: 'The darkest part of the night, after the solar midnight.',
            color: twilightPalette.night
        },
        'twilight-dawn-astronomical': {
            label: 'Astronomical twilight',
            description: 'The faintest dawn glow is visible. The sun is still far below the horizon.',
            color: twilightPalette.astronomical
        },
        'twilight-dawn-nautical': {
            label: 'Nautical twilight',
            description: 'The horizon becomes visible and brighter stars begin to fade.',
            color: twilightPalette.nautical
        },
        'twilight-dawn-civil': {
            label: 'Civil twilight',
            description: 'The sun is just below the horizon before sunrise.',
            color: twilightPalette.civil
        },
        'morning-golden-hour': {
            label: 'Morning golden hour',
            description: 'Low-angle light from the rising sun.',
            color: twilightPalette.dawn
        },
        'morning': {
            label: 'Morning',
            description: 'Daylight after sunrise and before the midday.',
            color: twilightPalette.morning
        },
        'midday': {
            label: 'Midday',
            description: 'The local solar middle of the day.',
            color: twilightPalette.midday
        },
        'afternoon': {
            label: 'Afternoon',
            description: 'Daylight after midday and before sunset.',
            color: twilightPalette.afternoon
        },
        'evening-golden-hour': {
            label: 'Evening golden hour',
            description: 'Low-angle light from the setting sun.',
            color: twilightPalette.evening
        },
        'twilight-dusk-civil': {
            label: 'Civil twilight',
            description: 'The sun is just below the horizon after sunset.',
            color: twilightPalette.civil
        },
        'twilight-dusk-nautical': {
            label: 'Nautical twilight',
            description: 'The horizon fades and the first stars become prominent.',
            color: twilightPalette.nautical
        },
        'twilight-dusk-astronomical': {
            label: 'Astronomical twilight',
            description: 'The faintest dusk glow is visible. The sun is already far below the horizon.',
            color: twilightPalette.astronomical
        }
    };
    return definitions[id] ?? null;
}

function getMoonTimesForCurrentRise(date: Date, latitude: number, longitude: number): SunCalc.MoonTimes {
    const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const previousDayStart = new Date(dayStart);
    previousDayStart.setDate(previousDayStart.getDate() - 1);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const followingDayEnd = new Date(dayEnd);
    followingDayEnd.setDate(followingDayEnd.getDate() + 1);
    const previousDate = new Date(previousDayStart);
    previousDate.setHours(12, 0, 0, 0);
    const followingDate = new Date(dayEnd);
    followingDate.setHours(12, 0, 0, 0);
    const previousTimes = SunCalc.getMoonTimes(previousDate, latitude, longitude);
    const currentTimes = SunCalc.getMoonTimes(date, latitude, longitude);
    const followingTimes = SunCalc.getMoonTimes(followingDate, latitude, longitude);

    if (currentTimes.alwaysUp || currentTimes.alwaysDown) {
        return currentTimes;
    }

    const riseCandidates = [previousTimes.rise, currentTimes.rise]
        .filter((value): value is Date => isValidDate(value) && value >= previousDayStart && value < dayEnd)
        .sort((first, second) => second.getTime() - first.getTime());
    const rise = riseCandidates[0];
    const setCandidates = [currentTimes.set, followingTimes.set]
        .filter((value): value is Date => isValidDate(value) && value > (rise ?? dayStart) && value < followingDayEnd)
        .sort((first, second) => first.getTime() - second.getTime());
    const set = setCandidates[0];

    return { rise, set };
}

function getMidnightWindow(dayStart: Date, dayEnd: Date, nadir: Date | null | undefined, nightEnd: Date | null | undefined): { start: Date; end: Date } | null {
    const center = isValidDate(nadir) && nadir >= dayStart && nadir <= dayEnd ? nadir : dayStart;
    const halfWindow = isValidDate(nightEnd) && nightEnd > center
        ? (nightEnd.getTime() - center.getTime()) * 0.15
        : 60 * 60 * 1000;
    const start = new Date(center.getTime() - halfWindow);
    const end = new Date(center.getTime() + halfWindow);

    return end > start ? { start, end } : null;
}

function getDayPercentageBoundary(sunrise: Date | null | undefined, solarNoon: Date | null | undefined, sunset: Date | null | undefined, fractionFromNoon: number): Date | null {
    if (!isValidDate(sunrise) || !isValidDate(solarNoon) || !isValidDate(sunset)) {
        return null;
    }

    return new Date(solarNoon.getTime() + (sunset.getTime() - sunrise.getTime()) * fractionFromNoon);
}

function createSegment(id: string, label: string, description: string, start: Date, end: Date, color: string, timelineStart: Date = start): TimelineSegment {
    return {
        id,
        label,
        description,
        start,
        end,
        startMinutes: minutesOnTimeline(start, timelineStart),
        endMinutes: minutesOnTimeline(end, timelineStart),
        color
    };
}

function minutesOnTimeline(date: Date, timelineStart: Date): number {
    const startDay = Date.UTC(timelineStart.getFullYear(), timelineStart.getMonth(), timelineStart.getDate());
    const dateDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const dayOffset = Math.round((dateDay - startDay) / 86400000);
    return minutesSinceMidnight(date) + dayOffset * 1440;
}

function minutesSinceMidnight(date: Date): number {
    return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function isValidDate(value: Date | null | undefined): value is Date {
    return value instanceof Date && !Number.isNaN(value.getTime());
}

export function formatTime(value: Date | null | undefined): string {
    if (!isValidDate(value)) {
        return 'Not visible';
    }

    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(value);
}

export function formatDateInput(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function describeMoonPhase(phase: number): string {
    if (phase < 0.0625 || phase >= 0.9375) return 'New moon';
    if (phase < 0.1875) return 'Waxing crescent';
    if (phase < 0.3125) return 'First quarter';
    if (phase < 0.4375) return 'Waxing gibbous';
    if (phase < 0.5625) return 'Full moon';
    if (phase < 0.6875) return 'Waning gibbous';
    if (phase < 0.8125) return 'Last quarter';
    return 'Waning crescent';
}
