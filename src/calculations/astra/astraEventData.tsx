import { Bird, Moon, MoonStar, Sun, Sunrise, Sunset } from 'lucide-react';
import MoonriseIcon from '../../assets/astra/moonrise.svg?react';
import MoonsetIcon from '../../assets/astra/moonset.svg?react';
import type { AstraIcon, SkyEvent } from './astraTypes';
import { formatMoonTime, isValidDate, minutesOnTimeline, minutesSinceMidnight } from './astraUtils';
import { formatTime, type AstronomyData, type TimelineSegment } from './sunTimes';

export function getTimelineSegmentIcon(segment: TimelineSegment, astronomy: AstronomyData): AstraIcon {
    if (segment.id === astronomy.moonSegment?.id) {
        return Moon;
    }

    if (astronomy.birdingSegments.some((birdingSegment) => birdingSegment.id === segment.id)) {
        return Bird;
    }

    return segment.label === 'Early night' || segment.label === 'Midnight' || segment.label === 'Late night'
        ? MoonStar
        : Sun;
}

export function buildSkyEvents(astronomy: AstronomyData): SkyEvent[] {
    const twilightEvents: SkyEvent[] = astronomy.twilightSegments.map((segment) => {
        const Icon = getTimelineSegmentIcon(segment, astronomy);
        return {
            id: `twilight-${segment.id}`,
            label: segment.label,
            value: formatTime(segment.start),
            icon: <Icon width={16} height={16} aria-hidden='true' />,
            color: segment.color,
            segment,
            minutes: segment.startMinutes
        };
    });
    const sunEvents: SkyEvent[] = [
        { id: 'sunrise', label: 'Sunrise', value: formatTime(astronomy.sunTimes.sunrise), time: astronomy.sunTimes.sunrise, icon: <Sunrise size={15} aria-hidden='true' /> },
        { id: 'solar-noon', label: 'Solar noon', value: formatTime(astronomy.sunTimes.solarNoon), time: astronomy.sunTimes.solarNoon, icon: <Sun size={15} aria-hidden='true' /> },
        { id: 'sunset', label: 'Sunset', value: formatTime(astronomy.sunTimes.sunset), time: astronomy.sunTimes.sunset, icon: <Sunset size={15} aria-hidden='true' /> }
    ].map((event) => ({
        ...event,
        color: '#e6a63f',
        segment: null,
        markerId: event.id,
        minutes: isValidDate(event.time) ? minutesSinceMidnight(event.time) : 2000
    }));
    const moonEvents: SkyEvent[] = [
        {
            id: 'moonrise',
            label: 'Moonrise',
            value: formatMoonTime(astronomy.moonTimes.rise, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown),
            time: astronomy.moonTimes.rise,
            icon: <MoonriseIcon width={15} height={15} aria-hidden='true' />,
            segment: null,
            markerId: 'moonrise'
        },
        {
            id: 'moonset',
            label: 'Moonset',
            value: formatMoonTime(astronomy.moonTimes.set, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown),
            time: astronomy.moonTimes.set,
            icon: <MoonsetIcon width={15} height={15} aria-hidden='true' />,
            segment: null,
            markerId: 'moonset'
        }
    ].map((event) => ({
        ...event,
        color: '#718aa6',
        minutes: isValidDate(event.time) ? minutesOnTimeline(event.time, astronomy.date) : 2100
    }));

    const orderedEvents = [...twilightEvents, ...sunEvents, ...moonEvents]
        .sort((first, second) => first.minutes - second.minutes);

    const morningGoldenIndex = orderedEvents.findIndex((event) => event.segment?.id.startsWith('morning-golden-hour'));
    const sunriseIndex = orderedEvents.findIndex((event) => event.id === 'sunrise');
    if (morningGoldenIndex >= 0 && sunriseIndex >= 0) {
        const [sunrise] = orderedEvents.splice(sunriseIndex, 1);
        const updatedMorningGoldenIndex = orderedEvents.findIndex((event) => event.segment?.id.startsWith('morning-golden-hour'));
        orderedEvents.splice(updatedMorningGoldenIndex, 0, sunrise);
    }

    const eveningGoldenIndex = orderedEvents.findIndex((event) => event.segment?.id.startsWith('evening-golden-hour'));
    const sunsetIndex = orderedEvents.findIndex((event) => event.id === 'sunset');
    if (eveningGoldenIndex >= 0 && sunsetIndex >= 0) {
        const [sunset] = orderedEvents.splice(sunsetIndex, 1);
        const updatedEveningGoldenIndex = orderedEvents.findIndex((event) => event.segment?.id.startsWith('evening-golden-hour'));
        orderedEvents.splice(updatedEveningGoldenIndex + 1, 0, sunset);
    }

    return orderedEvents;
}
