import { Moon, Sun } from 'lucide-react';
import { memo, useMemo, type CSSProperties } from 'react';
import styles from './AstraPage.module.css';
import { SkyEventList } from './astraEvents';
import type { SkyEvent } from './astraTypes';
import { formatMoonTime, isValidDate } from './astraUtils';
import { describeMoonPhase, formatTime, getAstronomyData, type AstronomyData, type TimelineSegment } from './sunTimes';

type AstraDetailsPanelProps = {
    astronomy: AstronomyData;
    now: Date;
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
    valueLabel: string;
    description: string;
    color: string;
}

export const AstraDetailsPanel = memo(function AstraDetailsPanel({ astronomy, now, selectedSegment, selectedMarkerId, skyEvents, onSelectEvent }: Readonly<AstraDetailsPanelProps>) {
    const isCurrentTimeSelected = selectedMarkerId === 'current-time';
    const hasSelection = selectedSegment !== null || selectedMarkerId !== null;
    const heading = getDetailHeading(astronomy, selectedSegment, selectedMarkerId, isCurrentTimeSelected);

    return (
        <div className={styles.astraSidePanels}>
            <aside className={styles.astraDetailsPanel}>
                <DetailHeading {...heading} />
                {hasSelection ? (
                    <DetailContent astronomy={astronomy} now={now} selectedSegment={selectedSegment} selectedMarkerId={selectedMarkerId} isCurrentTimeSelected={isCurrentTimeSelected} />
                ) : (
                    <CurrentSkySummary now={now} latitude={astronomy.latitude} longitude={astronomy.longitude} />
                )}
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

function getDetailHeading(astronomy: AstronomyData, selectedSegment: TimelineSegment | null, selectedMarkerId: string | null, isCurrentTimeSelected: boolean): DetailHeadingData {
    if (isCurrentTimeSelected) {
        return { title: 'Time', color: 'var(--astra-current)' };
    }

    if (selectedMarkerId === 'moon-phase') {
        return { title: 'Moon phase', color: 'var(--astra-muted)' };
    }

    if (selectedMarkerId === 'birding-times') {
        return { title: 'Birding times', color: '#347a72' };
    }

    if (selectedMarkerId === 'solar-noon') {
        return { title: 'Solar noon', color: '#e6a63f' };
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

    return { title: 'Sun & Moon', color: '#e6a63f' };
}

function DetailContent({ astronomy, now, selectedSegment, selectedMarkerId, isCurrentTimeSelected }: Readonly<{ astronomy: AstronomyData; now: Date; selectedSegment: TimelineSegment | null; selectedMarkerId: string | null; isCurrentTimeSelected: boolean }>) {
    if (isCurrentTimeSelected) {
        return (
            <>
                <p className={styles.astraDetailDescription}>The clock marker shows the current local time against the solar, moonlight and birding windows.</p>
                <div className={styles.astraTimeRange}><strong>{formatTime(now)}</strong><span>local time</span></div>
            </>
        );
    }

    if (selectedMarkerId === 'moon-phase') {
        const phaseName = describeMoonPhase(astronomy.moonIllumination.phase);
        const percentage = Math.round(astronomy.moonIllumination.fraction * 100);
        return (
            <>
                <p className={styles.astraDetailDescription}>The Moon is in its {phaseName.toLowerCase()} phase and {percentage}% illuminated.</p>
                <MoonIlluminationDetails fraction={astronomy.moonIllumination.fraction} phase={astronomy.moonIllumination.phase} />
            </>
        );
    }

    if (selectedMarkerId === 'birding-times') {
        return (
            <>
                <p className={styles.astraDetailDescription}>This ring shows prominent birding times, including dawn calls, feeding activity, thermals and evening owl activity.</p>
                <div className={styles.astraTimeRange}><strong>{astronomy.birdingSegments.length}</strong><span>birding windows</span></div>
            </>
        );
    }

    if (selectedMarkerId === 'solar-noon') {
        return (
            <>
                <p className={styles.astraDetailDescription}>Solar noon marks the Sun's highest point in the sky at this location.</p>
                <div className={styles.astraTimeRange}><strong>{formatTime(astronomy.sunTimes.solarNoon)}</strong><span>local solar noon</span></div>
            </>
        );
    }

    const skyMarker = getSkyMarkerDetails(astronomy, selectedMarkerId);
    if (skyMarker) {
        return (
            <>
                <p className={styles.astraDetailDescription}>{skyMarker.description}</p>
                <div className={styles.astraTimeRange}><strong>{skyMarker.value}</strong><span>{skyMarker.valueLabel}</span></div>
            </>
        );
    }

    if (selectedSegment) {
        const isMoonSelected = selectedSegment.id === astronomy.moonSegment?.id;
        return (
            <>
                <div className={styles.astraTimeRange}><strong>{formatTime(selectedSegment.start)}</strong><span className={styles.astraTimeSeparator}>-</span><strong>{formatTime(selectedSegment.end)}</strong></div>
                <p className={styles.astraDetailDescription}>{selectedSegment.description}</p>
                {isMoonSelected && <MoonIlluminationDetails fraction={astronomy.moonIllumination.fraction} phase={astronomy.moonIllumination.phase} />}
            </>
        );
    }

    return null;
}

function CurrentSkySummary({ now, latitude, longitude }: Readonly<{ now: Date; latitude: number; longitude: number }>) {
    const astronomy = useMemo(() => getAstronomyData(now, latitude, longitude), [latitude, longitude, now]);
    const sunrise = astronomy.sunTimes.sunrise;
    const sunset = astronomy.sunTimes.sunset;
    const sunStatus = isValidDate(sunrise) && isValidDate(sunset)
        ? now >= sunrise && now < sunset ? 'Above horizon' : 'Below horizon'
        : 'Sunrise and sunset unavailable';
    const moonPhase = describeMoonPhaseWithTrend(astronomy.moonIllumination.phase);
    const illumination = Math.round(astronomy.moonIllumination.fraction * 100);

    return (
        <div className={styles.astraCurrentSkySummary}>
            <div className={styles.astraCurrentSkyRow}>
                <Sun aria-hidden='true' />
                <div className={styles.astraCurrentSkyDetails}>
                    <div className={styles.astraCurrentSkyHeading}><strong>Sun</strong><span>{sunStatus}</span></div>
                    <p>Sunrise {formatTime(sunrise)} · Sunset {formatTime(sunset)}</p>
                </div>
            </div>
            <div className={styles.astraCurrentSkyRow}>
                <Moon aria-hidden='true' />
                <div className={styles.astraCurrentSkyDetails}>
                    <div className={styles.astraCurrentSkyHeading}><strong>Moon</strong><span>{moonPhase} · {illumination}% illuminated</span></div>
                    <p>Moonrise {formatMoonTime(astronomy.moonTimes.rise, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown)} · Moonset {formatMoonTime(astronomy.moonTimes.set, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown)}</p>
                </div>
            </div>
        </div>
    );
}

function getSkyMarkerDetails(astronomy: AstronomyData, markerId: string | null): SkyMarkerDetails | null {
    switch (markerId) {
        case 'sunrise':
            return { title: 'Sunrise', value: formatTime(astronomy.sunTimes.sunrise), valueLabel: 'local sunrise', description: "Sunrise marks the beginning of the day's direct sunlight at this location.", color: '#e6a63f' };
        case 'sunset':
            return { title: 'Sunset', value: formatTime(astronomy.sunTimes.sunset), valueLabel: 'local sunset', description: "Sunset marks the end of the day's direct sunlight at this location.", color: '#e6a63f' };
        case 'moonrise':
            return { title: 'Moonrise', value: formatMoonTime(astronomy.moonTimes.rise, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown), valueLabel: 'moonrise', description: 'Moonrise is when the Moon appears above the horizon at this location.', color: 'var(--astra-moon)' };
        case 'moonset':
            return { title: 'Moonset', value: formatMoonTime(astronomy.moonTimes.set, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown), valueLabel: 'moonset', description: 'Moonset is when the Moon falls below the horizon at this location.', color: 'var(--astra-moon)' };
        default:
            return null;
    }
}

function describeMoonPhaseWithTrend(phase: number): string {
    const phaseName = describeMoonPhase(phase);
    if (phaseName.startsWith('Waxing ') || phaseName.startsWith('Waning ')) {
        return phaseName;
    }

    return `${phaseName} \u00b7 ${phase < 0.5 ? 'Waxing' : 'Waning'}`;
}

function MoonIlluminationDetails({ fraction, phase }: Readonly<{ fraction: number; phase: number }>) {
    const percentage = Math.round(fraction * 100);

    return (
        <ul className={styles.astraMoonSelected}>
            <li className={styles.astraMoonPhaseName}><Moon size={18} aria-hidden='true' /><strong>{describeMoonPhaseWithTrend(phase)}</strong></li>
            <li className={styles.astraIllumination}><span className={styles.astraMoonPie} style={{ '--moon-illumination': `${percentage}%` } as CSSProperties} aria-label={`${percentage} percent illuminated`} /><strong>{percentage}%</strong><span>illuminated</span></li>
        </ul>
    );
}