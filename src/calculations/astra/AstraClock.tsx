import { ChevronLeft, ChevronRight, Clock3, Moon, Sunrise, Sunset } from 'lucide-react';
import { memo, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import MoonriseIcon from '../../assets/astra/moonrise.svg?react';
import MoonsetIcon from '../../assets/astra/moonset.svg?react';
import styles from './AstraPage.module.css';
import type { AstraIcon } from './astraTypes';
import { annularSectorPath, formatCurrentDate, formatMinutes, formatMoonTime, getSolarMidnightMinutes, polarPoint } from './astraUtils';
import { describeMoonPhase, formatDateInput, formatTime, type AstronomyData, type TimelineSegment } from './sunTimes';

type AstraClockPanelProps = {
    astronomy: AstronomyData;
    now: Date;
    currentMinutes: number;
    onDateChange: (value: string) => void;
    selectedSegment: TimelineSegment | null;
    selectedSegmentId: string | null;
    selectedMarkerId: string | null;
    onSelectSegment: (segment: TimelineSegment) => void;
    onSelectMarker: (markerId: string) => void;
    onClearSelection: () => void;
    onTimeChange: (minutes: number) => void;
    onResetTime: () => void;
}

export const AstraClockPanel = memo(function AstraClockPanel({ astronomy, now, currentMinutes, onDateChange, selectedSegment, selectedSegmentId, selectedMarkerId, onSelectSegment, onSelectMarker, onClearSelection, onTimeChange, onResetTime }: Readonly<AstraClockPanelProps>) {
    const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
        const target = event.target;
        if (target instanceof Element && target.closest('button, [role="button"], [role="slider"]')) {
            return;
        }

        onClearSelection();
        (document.activeElement as { blur?: () => void } | null)?.blur?.();
    };

    return (
        <div className={styles.astraClockPanel} onPointerDown={handlePointerDown}>
            <ClockCornerEvent markerId='sunrise' label='Sunrise' value={formatTime(astronomy.sunTimes.sunrise)} icon={Sunrise} position='top-left' tone='sun' selected={selectedMarkerId === 'sunrise'} onSelect={onSelectMarker} />
            <ClockCornerEvent markerId='sunset' label='Sunset' value={formatTime(astronomy.sunTimes.sunset)} icon={Sunset} position='top-right' tone='sun' selected={selectedMarkerId === 'sunset'} onSelect={onSelectMarker} />
            <ClockCornerEvent markerId='moonrise' label='Moonrise' value={formatMoonTime(astronomy.moonTimes.rise, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown)} icon={MoonriseIcon} position='bottom-left' tone='moon' selected={selectedMarkerId === 'moonrise'} onSelect={onSelectMarker} />
            <ClockCornerEvent markerId='moonset' label='Moonset' value={formatMoonTime(astronomy.moonTimes.set, astronomy.moonTimes.alwaysUp, astronomy.moonTimes.alwaysDown)} icon={MoonsetIcon} position='bottom-right' tone='moon' selected={selectedMarkerId === 'moonset'} onSelect={onSelectMarker} />
            <div className={styles.astraClockWrap}>
                <TimelineClock
                    astronomy={astronomy}
                    currentMinutes={currentMinutes}
                    onDateChange={onDateChange}
                    selectedSegment={selectedSegment}
                    selectedSegmentId={selectedSegmentId}
                    selectedMarkerId={selectedMarkerId}
                    currentDate={formatCurrentDate(astronomy.date)}
                    currentTime={formatTime(now)}
                    onSelectSegment={onSelectSegment}
                    onSelectMarker={onSelectMarker}
                    onTimeChange={onTimeChange}
                    onResetTime={onResetTime}
                />
            </div>
        </div>
    );
});

type TimelineClockProps = {
    astronomy: AstronomyData;
    currentMinutes: number;
    onDateChange: (value: string) => void;
    selectedSegment: TimelineSegment | null;
    selectedSegmentId: string | null;
    selectedMarkerId: string | null;
    currentDate: string;
    currentTime: string;
    onSelectSegment: (segment: TimelineSegment) => void;
    onSelectMarker: (markerId: string) => void;
    onTimeChange: (minutes: number) => void;
    onResetTime: () => void;
}

const TimelineClock = memo(function TimelineClock({ astronomy, currentMinutes, onDateChange, selectedSegment, selectedSegmentId, selectedMarkerId, currentDate, currentTime, onSelectSegment, onSelectMarker, onTimeChange, onResetTime }: Readonly<TimelineClockProps>) {
    const shiftDate = (amount: number) => {
        const nextDate = new Date(astronomy.date);
        nextDate.setDate(nextDate.getDate() + amount);
        onDateChange(formatDateInput(nextDate));
    };

    return (
        <svg className={styles.astraClock} viewBox='0 0 320 320' role='group' aria-label='Circular timeline of solar light, moonlight and birding periods. Tab through the rings, markers and time controls to select a period or change the time.'>
            <circle className={styles.astraClockFace} cx='160' cy='160' r='148' />
            {astronomy.twilightSegments.map((segment) => <RingSegment key={segment.id} segment={segment} segments={astronomy.twilightSegments} innerRadius={103} outerRadius={143} selected={segment.id === selectedSegmentId} onSelect={onSelectSegment} />)}
            {astronomy.birdingSegments.map((segment) => <BirdingSegment key={segment.id} segment={segment} segments={astronomy.birdingSegments} innerRadius={70} outerRadius={97} selected={segment.id === selectedSegmentId} onSelect={onSelectSegment} />)}
            <MoonPercentageMarker minutes={getSolarMidnightMinutes(astronomy.sunTimes.solarNoon)} fraction={astronomy.moonIllumination.fraction} phaseName={describeMoonPhase(astronomy.moonIllumination.phase)} selected={selectedMarkerId === 'moon-phase'} onSelect={onSelectMarker} />
            {astronomy.moonSegment && <MoonRingSegment segment={astronomy.moonSegment} selected={astronomy.moonSegment.id === selectedSegmentId} onSelect={onSelectSegment} />}
            <circle className={styles.astraClockCenter} cx='160' cy='160' r='60' />
            <circle
                className={styles.astraClockTimeJumpArea}
                cx='160'
                cy='160'
                r='60'
                aria-hidden='true'
                onClick={(event) => {
                    const minutes = getMinutesAtPointer(event.clientX, event.clientY, event.currentTarget.ownerSVGElement);
                    if (minutes !== null) {
                        onTimeChange(minutes);
                    }
                }}
            />
            <g className={styles.astraClockCenterContent} transform='translate(160 160)'>
                <g className={styles.astraClockDateNavigation} role='button' tabIndex={0} aria-label='Previous day' onClick={() => shiftDate(-1)} onKeyDown={(event) => handleKeyboardActivation(event, () => shiftDate(-1))}>
                    <title>Previous day</title>
                    <circle cx='-30' cy='-22' r='9' />
                    <ChevronLeft className={styles.astraClockDateNavigationIcon} x='-37' y='-29' width='14' height='14' aria-hidden='true' />
                </g>
                <g className={styles.astraClockDateToday} role='button' tabIndex={0} aria-label='Go to today' onClick={() => onDateChange(formatDateInput(new Date()))} onKeyDown={(event) => handleKeyboardActivation(event, () => onDateChange(formatDateInput(new Date())))}>
                    <title>Go to today</title>
                    <rect x='-23' y='-32.5' width='46' height='21' rx='10.5' />
                    <text className={styles.astraClockCenterDate} x='0' y='-22' textAnchor='middle' dominantBaseline='central'>{currentDate}</text>
                </g>
                <g className={styles.astraClockDateNavigation} role='button' tabIndex={0} aria-label='Next day' onClick={() => shiftDate(1)} onKeyDown={(event) => handleKeyboardActivation(event, () => shiftDate(1))}>
                    <title>Next day</title>
                    <circle cx='30' cy='-22' r='9' />
                    <ChevronRight className={styles.astraClockDateNavigationIcon} x='23' y='-29' width='14' height='14' aria-hidden='true' />
                </g>
                <g className={styles.astraClockTimeToday} role='button' tabIndex={0} aria-label='Reset to current time' onClick={onResetTime} onKeyDown={(event) => handleKeyboardActivation(event, onResetTime)}>
                    <title>Reset to current time</title>
                    <rect x='-24' y='25.5' width='48' height='18' rx='9' />
                    <text className={styles.astraClockCenterTime} x='0' y='34.5' textAnchor='middle' dominantBaseline='central'>{currentTime}</text>
                </g>
                {selectedSegment && <g className={styles.astraClockCenterSegment}>
                    <text className={styles.astraClockCenterSegmentTitle} x='0' y='-1' textAnchor='middle' dominantBaseline='middle' fill={selectedSegment.color}>{selectedSegment.label}</text>
                    <g className={styles.astraClockCenterSegmentRange}>
                        <text x='-9' y='12' textAnchor='end' dominantBaseline='middle' fill={selectedSegment.color}>{formatTime(selectedSegment.start)}</text>
                        <line className={styles.astraClockCenterSegmentSeparator} style={{ stroke: selectedSegment.color }} x1='-2.5' y1='12' x2='2.5' y2='12' />
                        <text x='9' y='12' textAnchor='start' dominantBaseline='middle' fill={selectedSegment.color}>{formatTime(selectedSegment.end)}</text>
                    </g>
                </g>}
            </g>
            <CurrentTimeMarker minutes={currentMinutes} onTimeChange={onTimeChange} />
        </svg>
    );
});

type SegmentProps = {
    segment: TimelineSegment;
    segments: TimelineSegment[];
    innerRadius: number;
    outerRadius: number;
    selected: boolean;
    onSelect: (segment: TimelineSegment) => void;
}

const RingSegment = memo(function RingSegment({ segment, segments, innerRadius, outerRadius, selected, onSelect }: Readonly<SegmentProps>) {
    const outlineStyle = { '--astra-outline-color': getContrastingColor(segment.color) } as CSSProperties;
    return (
        <g className={`${styles.astraClockSolarSegment}${selected ? ` ${styles.astraClockSegmentSelected}` : ''}`} tabIndex={0} role='button' aria-pressed={selected} aria-label={`${segment.label}, ${formatTime(segment.start)} to ${formatTime(segment.end)}`} onClick={() => onSelect(segment)} onKeyDown={(event) => handleKeyboardActivation(event, () => onSelect(segment))}>
            <path d={continuousSegmentPath(segment, segments, innerRadius, outerRadius)} fill={segment.color} stroke={segment.color} strokeWidth='0.9' strokeLinejoin='round' vectorEffect='non-scaling-stroke' />
            <path className={styles.astraClockSegmentOutline} style={outlineStyle} d={insetSegmentPath(segment, innerRadius, outerRadius)} />
        </g>
    );
});

const BirdingSegment = memo(function BirdingSegment({ segment, segments, innerRadius, outerRadius, selected, onSelect }: Readonly<SegmentProps>) {
    const outlineStyle = { '--astra-outline-color': getContrastingColor(segment.color) } as CSSProperties;
    return (
        <g className={`${styles.astraBirdingSegment}${selected ? ` ${styles.astraClockSegmentSelected}` : ''}`} tabIndex={0} role='button' aria-pressed={selected} aria-label={`${segment.label}, ${formatTime(segment.start)} to ${formatTime(segment.end)}`} onClick={() => onSelect(segment)} onKeyDown={(event) => handleKeyboardActivation(event, () => onSelect(segment))}>
            <path d={continuousSegmentPath(segment, segments, innerRadius, outerRadius)} fill={segment.color} stroke={segment.color} strokeWidth='0.9' strokeLinejoin='round' vectorEffect='non-scaling-stroke' />
            <path className={styles.astraClockSegmentOutline} style={outlineStyle} d={insetSegmentPath(segment, innerRadius, outerRadius)} />
        </g>
    );
});

const MoonRingSegment = memo(function MoonRingSegment({ segment, selected, onSelect }: Readonly<{ segment: TimelineSegment; selected: boolean; onSelect: (segment: TimelineSegment) => void }>) {
    const isFullDay = segment.endMinutes - segment.startMinutes >= 1439;
    const className = selected ? `${styles.astraMoonSegment} ${styles.astraClockSegmentSelected}` : styles.astraMoonSegment;
    const select = () => onSelect(segment);
    const outlineStyle = { '--astra-outline-color': getContrastingColor(segment.color) } as CSSProperties;

    if (isFullDay) {
        return (
            <g className={className} tabIndex={0} role='button' aria-pressed={selected} aria-label='Moonlight, all day' onClick={select} onKeyDown={(event) => handleKeyboardActivation(event, select)}>
                <path className={styles.astraMoonSegmentFill} d={fullAnnularPath(148, 160)} fillRule='evenodd' />
                <g className={styles.astraMoonSegmentOutline} style={outlineStyle}>
                    <circle cx='160' cy='160' r='150.25' />
                    <circle cx='160' cy='160' r='157.75' />
                </g>
            </g>
        );
    }

    return (
        <g className={className} tabIndex={0} role='button' aria-pressed={selected} aria-label={`${segment.label}, ${formatTime(segment.start)} to ${formatTime(segment.end)}`} onClick={select} onKeyDown={(event) => handleKeyboardActivation(event, select)}>
            <path className={styles.astraMoonSegmentFill} d={annularSectorPath(segment.startMinutes, segment.endMinutes, 148, 160)} />
            <path className={styles.astraMoonSegmentOutline} style={outlineStyle} d={insetStandaloneSegmentPath(segment.startMinutes, segment.endMinutes, 148, 160)} />
        </g>
    );
});

type ClockCornerPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
type ClockCornerTone = 'moon' | 'sun';

const cornerPositionClasses: Record<ClockCornerPosition, string> = {
    'top-left': styles.astraClockCornerTopLeft,
    'top-right': styles.astraClockCornerTopRight,
    'bottom-left': styles.astraClockCornerBottomLeft,
    'bottom-right': styles.astraClockCornerBottomRight
};

const cornerToneClasses: Record<ClockCornerTone, string> = {
    moon: styles.astraClockCornerMoon,
    sun: styles.astraClockCornerSun
};

const ClockCornerEvent = memo(function ClockCornerEvent({ markerId, label, value, icon: Icon, position, tone, selected, onSelect }: Readonly<{ markerId: string; label: string; value: string; icon: AstraIcon; position: ClockCornerPosition; tone: ClockCornerTone; selected: boolean; onSelect: (markerId: string) => void }>) {
    const className = `${styles.astraClockCorner} ${cornerPositionClasses[position]} ${cornerToneClasses[tone]}${selected ? ` ${styles.astraClockCornerSelected}` : ''}`;
    return (
        <button type='button' className={className} aria-label={`${label} ${value}`} aria-pressed={selected} onClick={() => onSelect(markerId)}>
            <span className={styles.astraClockCornerIcon}><Icon aria-hidden='true' /></span>
            <span className={styles.astraClockCornerText}><small>{label}</small><strong>{value}</strong></span>
        </button>
    );
});

const CurrentTimeMarker = memo(function CurrentTimeMarker({ minutes, onTimeChange }: Readonly<{ minutes: number; onTimeChange: (minutes: number) => void }>) {
    const hasDragged = useRef(false);
    const point = polarPoint(minutes, 60);
    const lineStart = polarPoint(minutes, 68);
    const lineEnd = polarPoint(minutes, 164);
    const label = `Current time ${formatMinutes(minutes)}`;
    const handlePointerDown = (event: PointerEvent<SVGGElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const nextMinutes = getMinutesAtPointer(event.clientX, event.clientY, event.currentTarget.ownerSVGElement);
        if (nextMinutes !== null) {
            hasDragged.current = true;
            onTimeChange(nextMinutes);
        }
        else {
            hasDragged.current = false;
        }
    };
    const handlePointerMove = (event: PointerEvent<SVGGElement>) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
            return;
        }

        const nextMinutes = getMinutesAtPointer(event.clientX, event.clientY, event.currentTarget.ownerSVGElement);
        if (nextMinutes !== null) {
            hasDragged.current = true;
            onTimeChange(nextMinutes);
        }
    };
    const handlePointerUp = (event: PointerEvent<SVGGElement>) => {
        if (hasDragged.current) {
            const nextMinutes = getMinutesAtPointer(event.clientX, event.clientY, event.currentTarget.ownerSVGElement);
            if (nextMinutes !== null) {
                onTimeChange(nextMinutes);
            }
        }

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    };
    const handlePointerCancel = (event: PointerEvent<SVGGElement>) => {
        hasDragged.current = false;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    };
    const handleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
        const minuteSteps: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 };
        if (event.key in minuteSteps) {
            event.preventDefault();
            onTimeChange(Math.max(0, Math.min(1439, Math.floor(minutes) + minuteSteps[event.key])));
        }
        else if (event.key === 'Home') {
            event.preventDefault();
            onTimeChange(0);
        }
        else if (event.key === 'End') {
            event.preventDefault();
            onTimeChange(1439);
        }
    };

    return (
        <g className={`${styles.astraChartMarker} ${styles.astraCurrentTimeMarker}`} role='slider' tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={1439} aria-valuenow={Math.floor(minutes)} aria-valuetext={formatMinutes(minutes)} onKeyDown={handleKeyDown} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerCancel}>
            <line className={styles.astraCurrentTimeLineHitArea} x1={lineStart.x} y1={lineStart.y} x2={lineEnd.x} y2={lineEnd.y} />
            <line className={styles.astraCurrentTimeLine} x1={lineStart.x} y1={lineStart.y} x2={lineEnd.x} y2={lineEnd.y} />
            <circle className={styles.astraCurrentTimeHitArea} cx={point.x} cy={point.y} r='8' />
            <Clock3 className={styles.astraCurrentTimeIcon} x={point.x - 7} y={point.y - 7} width='14' height='14' aria-hidden='true' />
        </g>
    );
});

const MoonPercentageMarker = memo(function MoonPercentageMarker({ minutes, fraction, phaseName, selected, onSelect }: Readonly<{ minutes: number; fraction: number; phaseName: string; selected: boolean; onSelect: (markerId: string) => void }>) {
    const point = polarPoint(minutes, 99);
    const select = () => onSelect('moon-phase');
    const percentage = Math.round(fraction * 100);

    return (
        <g className={`${styles.astraBirdingPhaseMarker}${selected ? ` ${styles.astraBirdingMarkerSelected}` : ''}`} role='button' tabIndex={0} aria-pressed={selected} aria-label={`${phaseName}, ${percentage} percent illuminated`} onClick={select} onKeyDown={(event) => handleKeyboardActivation(event, select)}>
            <circle className={styles.astraBirdingPhaseMarkerPad} cx={point.x} cy={point.y} r='18.5' />
            <Moon className={styles.astraBirdingPhaseIcon} x={point.x - 8} y={point.y - 15} width='16' height='16' aria-hidden='true' />
            <text x={point.x} y={point.y + 9} textAnchor='middle' dominantBaseline='middle'>{percentage}%</text>
        </g>
    );
});

function handleKeyboardActivation(event: KeyboardEvent<SVGElement>, onSelect: () => void): void {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onSelect();
    }
}

const SEGMENT_SEAM_OVERLAP_MINUTES = 0.75;
const SEGMENT_OUTLINE_PADDING = 2.25;

function continuousSegmentPath(segment: TimelineSegment, segments: TimelineSegment[], innerRadius: number, outerRadius: number): string {
    const overlapsPrevious = segments.some((candidate) => candidate !== segment && isSameTimelineBoundary(candidate.endMinutes, segment.startMinutes));
    const overlapsNext = segments.some((candidate) => candidate !== segment && isSameTimelineBoundary(candidate.startMinutes, segment.endMinutes));
    const startMinutes = segment.startMinutes - (overlapsPrevious ? SEGMENT_SEAM_OVERLAP_MINUTES : 0);
    const endMinutes = segment.endMinutes + (overlapsNext ? SEGMENT_SEAM_OVERLAP_MINUTES : 0);
    return annularSectorPath(startMinutes, endMinutes, innerRadius, outerRadius);
}

function insetSegmentPath(segment: TimelineSegment, innerRadius: number, outerRadius: number): string {
    return insetStandaloneSegmentPath(segment.startMinutes, segment.endMinutes, innerRadius, outerRadius);
}

function insetStandaloneSegmentPath(startMinutes: number, endMinutes: number, innerRadius: number, outerRadius: number): string {
    const middleRadius = (innerRadius + outerRadius) / 2;
    const edgeInsetMinutes = arcDistanceToMinutes(SEGMENT_OUTLINE_PADDING, middleRadius);
    return annularSectorPath(startMinutes + edgeInsetMinutes, endMinutes - edgeInsetMinutes, innerRadius + SEGMENT_OUTLINE_PADDING, outerRadius - SEGMENT_OUTLINE_PADDING);
}

function arcDistanceToMinutes(distance: number, radius: number): number {
    return (distance / radius) * (1440 / (Math.PI * 2));
}

function getContrastingColor(color: string): string {
    if (color === 'var(--astra-night)' || color === 'var(--astra-midnight)') {
        return `color-mix(in srgb, ${color} 58%, white)`;
    }

    const channels = color.match(/^#([0-9a-f]{6})$/i)?.[1].match(/.{2}/g);
    if (!channels) {
        return color;
    }

    const rgb = channels.map((channel) => Number.parseInt(channel, 16));
    const linear = rgb.map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    const target = luminance > 0.32 ? 0 : 255;
    const contrast = rgb.map((channel) => Math.round(channel + (target - channel) * 0.42));
    return `rgb(${contrast.join(' ')})`;
}

function fullAnnularPath(innerRadius: number, outerRadius: number): string {
    return `M 160 ${160 - outerRadius} A ${outerRadius} ${outerRadius} 0 0 1 160 ${160 + outerRadius} A ${outerRadius} ${outerRadius} 0 0 1 160 ${160 - outerRadius} Z M 160 ${160 - innerRadius} A ${innerRadius} ${innerRadius} 0 0 0 160 ${160 + innerRadius} A ${innerRadius} ${innerRadius} 0 0 0 160 ${160 - innerRadius} Z`;
}

function isSameTimelineBoundary(first: number, second: number): boolean {
    const difference = Math.abs(first - second);
    return difference < 0.001 || Math.abs(difference - 1440) < 0.001;
}

function getMinutesAtPointer(clientX: number, clientY: number, svg: SVGSVGElement | null): number | null {
    const inverseMatrix = svg?.getScreenCTM()?.inverse();
    if (!inverseMatrix) {
        return null;
    }

    const point = new DOMPoint(clientX, clientY).matrixTransform(inverseMatrix);
    const angle = Math.atan2(point.y - 160, point.x - 160) + Math.PI / 2;
    const normalizedAngle = (angle + Math.PI * 2) % (Math.PI * 2);
    return Math.round((normalizedAngle / (Math.PI * 2)) * 1440) % 1440;
}