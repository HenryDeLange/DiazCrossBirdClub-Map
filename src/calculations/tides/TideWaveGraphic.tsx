import { ChevronLeft, ChevronRight, Clock3, WavesHorizontal } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type AnimationEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { getLocalCalendarDateParts, getZonedDayInterval } from '../components/dateLocationUtils';
import { formatCurrentDate } from '../astra/astraUtils';
import styles from './TidesPage.module.css';
import type { WeightedTideExtreme } from './tideData';
import { createSmoothPath, formatDateInput, formatLevel, formatTideTime, getCurrentTimePoint, getMinutesOfDayInTimeZone, getWaveChartPoints, getWaveChartTicks, getZonedDateTimeForSelectedDate } from './tidesUtils';

type WaveChartFrame = {
    date: Date;
    dateKey: string;
    sourceExtremes: WeightedTideExtreme[];
    scaleExtremes: WeightedTideExtreme[];
    chartPoints: ReturnType<typeof getWaveChartPoints>;
    visibleChartPoints: ReturnType<typeof getWaveChartPoints>;
    wavePath: string;
    areaPath: string;
}

type WaveChartTransition = {
    dateKey: string;
    direction: -1 | 0 | 1;
    outgoing: WaveChartFrame;
    incoming: WaveChartFrame;
}

type TideWaveGraphicProps = {
    extremes: WeightedTideExtreme[];
    date: Date;
    now: Date;
    onDateChange: (value: string) => void;
    onTimeChange: (value: Date) => void;
}

function createWaveChartFrame(extremes: WeightedTideExtreme[], date: Date, sourceExtremes = extremes, scaleExtremes = extremes): WaveChartFrame {
    const chartPoints = getWaveChartPoints(extremes, date, scaleExtremes);
    const wavePath = createSmoothPath(chartPoints);

    return {
        date,
        dateKey: formatDateInput(date),
        sourceExtremes,
        scaleExtremes,
        chartPoints,
        visibleChartPoints: chartPoints.filter(({ x }) => x >= 20 && x <= 980),
        wavePath,
        areaPath: `${wavePath} L ${chartPoints.at(-1)?.x ?? 0} 198 L ${chartPoints[0]?.x ?? 0} 198 Z`
    };
}

export const TideWaveGraphic = memo(function TideWaveGraphic({ extremes, date, now, onDateChange, onTimeChange }: Readonly<TideWaveGraphicProps>) {
    const chartFrame = useMemo(() => createWaveChartFrame(extremes, date), [date, extremes]);
    const chartKey = chartFrame.dateKey;
    const [displayFrame, setDisplayFrame] = useState(chartFrame);
    const [chartTransition, setChartTransition] = useState<WaveChartTransition | null>(null);
    const previousFrame = useRef(chartFrame);
    const activeFrame = displayFrame.dateKey === chartKey ? displayFrame : chartFrame;
    const activeTransition = chartTransition?.dateKey === chartKey ? chartTransition : null;
    const timeZone = extremes[0]?.timeZone ?? 'UTC';
    const chartTicks = useMemo(() => getWaveChartTicks(date, timeZone), [date, timeZone]);
    const currentTimePoint = getCurrentTimePoint(activeFrame.chartPoints, timeZone, now);
    const currentTimeLabel = `Selected time ${formatTideTime(now, timeZone)}`;
    const minutesOfDay = getMinutesOfDayInTimeZone(now, timeZone);
    const pendingMinutes = useRef<number | null>(null);
    const pendingFrame = useRef<number | null>(null);

    useLayoutEffect(() => {
        const previous = previousFrame.current;
        if (previous.dateKey === chartKey) {
            if (previous !== chartFrame) {
                previousFrame.current = chartFrame;
                setDisplayFrame(chartFrame);
                setChartTransition(null);
            }
            return;
        }

        const dayDifference = (Date.parse(chartKey) - Date.parse(previous.dateKey)) / 86_400_000;
        const direction = dayDifference === 1 ? 1 : dayDifference === -1 ? -1 : 0;
        if (direction === 0) {
            const outgoing = previous;
            previousFrame.current = chartFrame;
            setDisplayFrame(chartFrame);
            setChartTransition({ dateKey: chartKey, direction, outgoing, incoming: chartFrame });
            return;
        }

        // Scale both frames from the union of the two days' extremes so
        // neither day's points map outside the chart's padded range. Scaling
        // the incoming frame from the previous day alone lets later days
        // drift out of range on repeated prev/next navigation, which made
        // the area fill break (unfilled below the line, filled above it).
        const transitionScaleExtremes = [...previous.sourceExtremes, ...chartFrame.sourceExtremes];
        const outgoing = createWaveChartFrame(previous.sourceExtremes, previous.date, previous.sourceExtremes, transitionScaleExtremes);
        const incoming = createWaveChartFrame(chartFrame.sourceExtremes, chartFrame.date, chartFrame.sourceExtremes, transitionScaleExtremes);
        previousFrame.current = incoming;
        setDisplayFrame(incoming);
        setChartTransition({ dateKey: chartKey, direction, outgoing, incoming });
    }, [chartFrame, chartKey]);

    useEffect(() => () => {
        if (pendingFrame.current !== null) {
            cancelAnimationFrame(pendingFrame.current);
        }
    }, []);

    const setTimeFromMinutes = (value: number) => {
        const boundedMinutes = Math.max(0, Math.min(1439, value));
        if (boundedMinutes === minutesOfDay) {
            return;
        }

        onTimeChange(getZonedDateTimeForSelectedDate(date, timeZone, Math.floor(boundedMinutes / 60), boundedMinutes % 60));
    };

    const getMinutesFromClientX = (clientX: number, svg: SVGSVGElement | null) => {
        const bounds = svg?.getBoundingClientRect();
        if (!bounds?.width) {
            return null;
        }

        const pointerX = ((clientX - bounds.left) / bounds.width) * 1000;
        const chartX = Math.max(20, Math.min(980, pointerX));
        return Math.max(0, Math.min(1439, Math.round(((chartX - 20) / 960) * 1440)));
    };

    const getMinutesFromPointer = (event: PointerEvent<SVGSVGElement>) => getMinutesFromClientX(event.clientX, event.currentTarget);

    const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
        if (!event.isPrimary || event.button !== 0) {
            return;
        }

        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const nextMinutes = getMinutesFromPointer(event);
        if (nextMinutes !== null) {
            setTimeFromMinutes(nextMinutes);
        }
    };

    const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
            return;
        }

        const nextMinutes = getMinutesFromPointer(event);
        if (nextMinutes === null) {
            return;
        }

        pendingMinutes.current = nextMinutes;
        if (pendingFrame.current === null) {
            pendingFrame.current = requestAnimationFrame(() => {
                pendingFrame.current = null;
                const pending = pendingMinutes.current;
                pendingMinutes.current = null;
                if (pending !== null) {
                    setTimeFromMinutes(pending);
                }
            });
        }
    };

    const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
        if (pendingFrame.current !== null) {
            cancelAnimationFrame(pendingFrame.current);
            pendingFrame.current = null;
        }
        pendingMinutes.current = null;
        const nextMinutes = getMinutesFromPointer(event);
        if (nextMinutes !== null) {
            setTimeFromMinutes(nextMinutes);
        }

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    };

    const handleChartClick = (event: MouseEvent<SVGSVGElement>) => {
        const nextMinutes = getMinutesFromClientX(event.clientX, event.currentTarget);
        if (nextMinutes !== null) {
            setTimeFromMinutes(nextMinutes);
        }
    };

    const handleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
        const minuteSteps: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 };
        if (event.key in minuteSteps) {
            event.preventDefault();
            setTimeFromMinutes(minutesOfDay + minuteSteps[event.key]);
        }
        else if (event.key === 'Home') {
            event.preventDefault();
            setTimeFromMinutes(0);
        }
        else if (event.key === 'End') {
            event.preventDefault();
            setTimeFromMinutes(1439);
        }
    };

    const shiftDate = (amount: -1 | 1) => {
        const nextDate = new Date(date);
        nextDate.setDate(nextDate.getDate() + amount);
        onDateChange(formatDateInput(nextDate));
    };

    const renderChartFrame = (frame: WaveChartFrame, className?: string, isIncoming = false, isDirectDateChange = false) => (
        <g
            key={frame.dateKey}
            className={className}
            onAnimationEnd={isIncoming ? handleChartAnimationEnd : undefined}
        >
            <g clipPath='url(#tides-wave-plot-clip)'>
                <g className={isDirectDateChange ? styles.tidesWaveShapeDateTransition : undefined}>
                    <path className={styles.tidesWaveArea} d={frame.areaPath} />
                    <path className={styles.tidesWaveLine} d={frame.wavePath} />
                </g>
            </g>
            {frame.visibleChartPoints.map(({ x, y, extreme }, index) => (
                <g key={`${extreme.time.toISOString()}-${index}`} className={`${styles.tidesWavePointGroup} ${extreme.high ? styles.tidesWavePointGroupHigh : styles.tidesWavePointGroupLow}`}>
                    <line className={styles.tidesWaveTimeGuide} x1={x} y1={y + 8} x2={x} y2='228' />
                    <circle className={styles.tidesWavePoint} cx={x} cy={y} r='8' />
                    <text className={styles.tidesWaveValue} x={x} y={y - 20} textAnchor='middle'>{formatLevel(extreme.level)} m</text>
                    <text className={styles.tidesWaveTime} x={x} y='246' textAnchor='middle'>{formatTideTime(extreme.time, extreme.timeZone)}</text>
                </g>
            ))}
        </g>
    );

    function handleChartAnimationEnd(event: AnimationEvent<SVGGElement>) {
        if (event.target === event.currentTarget) {
            setChartTransition((current) => current?.dateKey === chartKey ? null : current);
        }
    }

    const summaryExtremes = useMemo(() => {
        const { start, end } = getZonedDayInterval(getLocalCalendarDateParts(date), timeZone);
        return extremes
            .filter((extreme) => extreme.time >= start && extreme.time < end)
            .slice()
            .sort((first, second) => first.time.getTime() - second.time.getTime());
    }, [date, extremes, timeZone]);

    const transitionClass = activeTransition?.direction === 1
        ? styles.tidesWaveChartNext
        : styles.tidesWaveChartPrevious;
    const chartLayers = activeTransition
        ? activeTransition.direction === 0
            ? [
                renderChartFrame(activeTransition.outgoing, styles.tidesWaveChartDirectOut, false, true),
                renderChartFrame(activeTransition.incoming, styles.tidesWaveChartDirectIn, true, true)
            ]
            : [
                renderChartFrame(activeTransition.outgoing, `${styles.tidesWaveChartCarouselOut} ${transitionClass}`),
                renderChartFrame(activeTransition.incoming, `${styles.tidesWaveChartCarouselIn} ${transitionClass}`, true)
            ]
        : [renderChartFrame(activeFrame)];

    return (
        <section className={styles.tidesWavePanel} aria-labelledby='tides-wave-title'>
            <header className={styles.tidesWaveHeader}>
                <h2 id='tides-wave-title'>
                    <WavesHorizontal aria-hidden='true' />
                    <span>Tide Estimates</span>
                    <span className={styles.tidesWaveNavigation}>
                        <button type='button' className={styles.tidesDayButton} onClick={() => shiftDate(-1)} aria-label='Previous day' title='Previous day'><ChevronLeft aria-hidden='true' /></button>
                        <button type='button' className={styles.tidesDayDateButton} onClick={() => onDateChange(formatDateInput(new Date()))} aria-label='Go to today' title='Go to today'>
                            <time className={styles.tidesDayDate} dateTime={formatDateInput(date)}>{formatCurrentDate(date)}</time>
                        </button>
                        <button type='button' className={styles.tidesDayButton} onClick={() => shiftDate(1)} aria-label='Next day' title='Next day'><ChevronRight aria-hidden='true' /></button>
                    </span>
                </h2>
            </header>
            <div className={styles.tidesWaveGraphic}>
                <svg
                    viewBox='0 -26 1000 312'
                    role='group'
                    aria-label='Estimated tide heights across 24 hours. Click, tap, or drag the graph to select a time, or focus the time marker and use the arrow keys, Home, or End.'
                    aria-describedby='tides-wave-summary'
                    data-drawer-swipe-ignore
                    onClick={handleChartClick}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                >
                    <defs>
                        <clipPath id='tides-wave-plot-clip'>
                            <rect x='20' y='0' width='960' height='230' />
                        </clipPath>
                        <clipPath id='tides-wave-transition-clip'>
                            <rect x='20' y='0' width='960' height='265' />
                        </clipPath>
                    </defs>
                    {activeTransition && activeTransition.direction !== 0
                        ? <g clipPath='url(#tides-wave-transition-clip)'>{chartLayers}</g>
                        : chartLayers}
                    <g clipPath='url(#tides-wave-plot-clip)'>
                        {currentTimePoint && <line className={styles.tidesCurrentTimeLine} x1={currentTimePoint.x} y1='8' x2={currentTimePoint.x} y2='220' />}
                    </g>
                    {currentTimePoint && <g
                        className={styles.tidesCurrentTimeMarker}
                        role='slider'
                        tabIndex={0}
                        aria-label='Selected tide time'
                        aria-valuemin={0}
                        aria-valuemax={1439}
                        aria-valuenow={minutesOfDay}
                        aria-valuetext={formatTideTime(now, timeZone)}
                        onKeyDown={handleKeyDown}
                    >
                        <title>{currentTimeLabel}. Drag or use the arrow keys to change time.</title>
                        <line className={styles.tidesCurrentTimeHitArea} x1={currentTimePoint.x} y1='8' x2={currentTimePoint.x} y2='220' />
                        <circle className={styles.tidesCurrentTimeCircle} cx={currentTimePoint.x} cy='-8' r='16' />
                        <Clock3 className={styles.tidesCurrentTimeIcon} x={currentTimePoint.x - 14} y={-22} width='28' height='28' aria-hidden='true' />
                    </g>}
                    {chartTicks.map((tick) => (
                        <g key={tick.label} className={styles.tidesWaveTick}>
                            <line x1={tick.x} y1='220' x2={tick.x} y2='228' />
                            <text x={tick.x} y='274' textAnchor='middle'>{tick.label}</text>
                        </g>
                    ))}
                </svg>
                <div id='tides-wave-summary' className={styles.tidesWaveSummary}>
                    {summaryExtremes.length > 0 ? (
                        <table>
                            <caption>Tide extremes for {formatCurrentDate(date)}. Times are in the tide station&apos;s local time.</caption>
                            <thead>
                                <tr><th scope='col'>Time</th><th scope='col'>Type</th><th scope='col'>Height</th></tr>
                            </thead>
                            <tbody>
                                {summaryExtremes.map((extreme) => (
                                    <tr key={`${extreme.time.toISOString()}-${extreme.high ? 'high' : 'low'}`}>
                                        <th scope='row'>{formatTideTime(extreme.time, extreme.timeZone)}</th>
                                        <td>{extreme.high ? 'High tide' : 'Low tide'}</td>
                                        <td>{formatLevel(extreme.level)} m</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <p>No tide extremes are available for this day.</p>
                    )}
                </div>
            </div>
        </section>
    );
});