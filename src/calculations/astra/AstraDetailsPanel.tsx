import { memo } from 'react';
import styles from './AstraPage.module.css';
import { SkyEventList } from './astraEvents';
import type { SkyEvent } from './astraTypes';
import { formatMoonTime } from './astraUtils';
import { describeMoonPhase, formatTime, type AstronomyData, type TimelineSegment } from './sunTimes';

type AstraDetailsPanelProps = {
    astronomy: AstronomyData;
    currentMinutes: number;
    selectedSegment: TimelineSegment | null;
    selectedMarkerId: string | null;
    skyEvents: SkyEvent[];
    onSelectEvent: (event: SkyEvent) => void;
}

type DetailHeadingData = {
    title: string;
    color: string;
}

type SkyMarkerDetails = {
    title: string;
    value: string;
    description: string;
    color: string;
}

export const AstraDetailsPanel = memo(function AstraDetailsPanel({ astronomy, currentMinutes, selectedSegment, selectedMarkerId, skyEvents, onSelectEvent }: Readonly<AstraDetailsPanelProps>) {
    const displayedSegment = selectedSegment ?? (selectedMarkerId === null ? getSegmentAtMinutes(astronomy.twilightSegments, currentMinutes) : null);
    const heading = getDetailHeading(astronomy, displayedSegment, selectedMarkerId);

    return (
        <div className={styles.astraSidePanels}>
            <aside className={styles.astraDetailsPanel}>
                <DetailHeading {...heading} />
                <DetailContent astronomy={astronomy} selectedSegment={displayedSegment} selectedMarkerId={selectedMarkerId} />
            </aside>
            <SkyEventList events={skyEvents} selectedSegmentId={selectedSegment?.id ?? null} selectedMarkerId={selectedMarkerId} onSelect={onSelectEvent} />
        </div>
    );
});

const DetailHeading = memo(function DetailHeading({ title, color }: Readonly<DetailHeadingData>) {
    return (
        <div className={styles.astraDetailHeading}>
            <span
                className={styles.astraDetailSwatch}
                style={{ backgroundColor: `color-mix(in srgb, ${color} 90%, var(--astra-surface))` }}
            />
            <div>
                <h2>{title}</h2>
            </div>
        </div>
    );
});

function getDetailHeading(astronomy: AstronomyData, selectedSegment: TimelineSegment | null, selectedMarkerId: string | null): DetailHeadingData {
    if (selectedMarkerId === 'moon-phase') {
        return { title: 'Moon phase', color: 'var(--astra-muted)' };
    }

    const skyMarker = getSkyMarkerDetails(astronomy, selectedMarkerId);
    if (skyMarker) {
        return { title: skyMarker.title, color: skyMarker.color };
    }

    if (selectedSegment) {
        return {
            title: selectedSegment.label,
            color: selectedSegment.color
        };
    }

    return { title: 'Sky event', color: 'var(--astra-muted)' };
}

function DetailContent({ astronomy, selectedSegment, selectedMarkerId }: Readonly<{ astronomy: AstronomyData; selectedSegment: TimelineSegment | null; selectedMarkerId: string | null }>) {
    if (selectedMarkerId === 'moon-phase') {
        return (
            <p className={styles.astraDetailDescription}>{getMoonPhaseDescription(astronomy.moonIllumination.phase, astronomy.moonIllumination.fraction)}</p>
        );
    }

    const skyMarker = getSkyMarkerDetails(astronomy, selectedMarkerId);
    if (skyMarker) {
        return (
            <>
                <div className={styles.astraTimeRange}><strong>{skyMarker.value}</strong></div>
                <p className={styles.astraDetailDescription}>{skyMarker.description}</p>
            </>
        );
    }

    if (selectedSegment) {
        return (
            <>
                <div className={styles.astraTimeRange}><strong>{formatTime(selectedSegment.start)}</strong><span className={styles.astraTimeSeparator}>-</span><strong>{formatTime(selectedSegment.end)}</strong></div>
                <p className={styles.astraDetailDescription}>{selectedSegment.description}</p>
            </>
        );
    }

    return null;
}

function getSkyMarkerDetails(astronomy: AstronomyData, markerId: string | null): SkyMarkerDetails | null {
    switch (markerId) {
        case 'sunrise':
            return {
                title: 'Sunrise',
                value: formatTime(astronomy.sunTimes.sunrise),
                description: "The sun rises above the horizon at this location.",
                color: '#e6a63f'
            };
        case 'sunset':
            return {
                title: 'Sunset',
                value: formatTime(astronomy.sunTimes.sunset),
                description: "The sun sets below the horizon at this location.",
                color: '#e6a63f'
            };
        case 'solar-noon':
            return {
                title: 'Solar noon',
                value: formatTime(astronomy.sunTimes.solarNoon),
                description: "Solar noon marks the Sun's highest point in the sky at this location.",
                color: '#e6a63f'
            };
        case 'moonrise':
            return {
                title: 'Moonrise',
                value: formatMoonTime(astronomy.moonTimes.rise, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown),
                description: 'The Moon rises above the horizon at this location.',
                color: 'var(--astra-moon)'
            };
        case 'moonset':
            return {
                title: 'Moonset',
                value: formatMoonTime(astronomy.moonTimes.set, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown),
                description: 'The Moon falls below the horizon at this location.',
                color: 'var(--astra-moon)'
            };
        default:
            return null;
    }
}

function getSegmentAtMinutes(segments: TimelineSegment[], minutes: number): TimelineSegment | null {
    const normalizedMinutes = ((minutes % 1440) + 1440) % 1440;
    const candidates = [normalizedMinutes, normalizedMinutes - 1440, normalizedMinutes + 1440];
    return segments.find((segment) => candidates.some((candidate) => candidate >= segment.startMinutes && candidate < segment.endMinutes)) ?? null;
}

function getMoonPhaseDescription(phase: number, fraction: number): string {
    const phaseName = describeMoonPhase(phase);
    const percentage = Math.round(fraction * 100);
    const clearPhaseName = phaseName === 'First quarter'
        ? 'waxing first quarter'
        : phaseName === 'Last quarter'
            ? 'waning last quarter'
            : phaseName.toLowerCase();

    return `The Moon is in its ${clearPhaseName} phase and ${percentage}% illuminated.`;
}