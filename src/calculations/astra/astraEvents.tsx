import { memo } from 'react';
import styles from './AstraPage.module.css';
import type { SkyEvent } from './astraTypes';
import { formatTime } from './sunTimes';

type SkyEventListProps = {
    events: SkyEvent[];
    selectedSegmentId: string | null;
    selectedMarkerId: string | null;
    onSelect: (event: SkyEvent) => void;
}

export const SkyEventList = memo(function SkyEventList({ events, selectedSegmentId, selectedMarkerId, onSelect }: Readonly<SkyEventListProps>) {
    return (
        <section className={styles.astraEventTableWrap} aria-labelledby='astra-event-table-title'>
            <div className={styles.astraEventTableHeading}><h3 id='astra-event-table-title'>Sky events</h3></div>
            <div className={styles.astraEventTable} role='list'>
                {events.map((event) => <SkyEventRow key={event.id} event={event} isSelected={(event.segment?.id === selectedSegmentId) || event.markerId === selectedMarkerId} onSelect={onSelect} />)}
            </div>
        </section>
    );
});

const SkyEventRow = memo(function SkyEventRow({ event, isSelected, onSelect }: Readonly<{ event: SkyEvent; isSelected: boolean; onSelect: (event: SkyEvent) => void }>) {
    const time = event.segment
        ? <span className={styles.astraEventTimeRange}><span>{formatTime(event.segment.start)}</span><span className={styles.astraEventTimeSeparator}>-</span><span>{formatTime(event.segment.end)}</span></span>
        : event.value;
    const content = <><span className={styles.astraEventIcon} style={{ color: event.color }}>{event.icon}</span><span className={styles.astraEventLabel}>{event.label}</span><strong>{time}</strong></>;

    if (!event.segment && !event.markerId) {
        return <div className={`${styles.astraEventRow} ${styles.astraEventRowDisabled}`} role='listitem'>{content}</div>;
    }

    return <button type='button' className={`${styles.astraEventRow}${isSelected ? ` ${styles.astraEventRowSelected}` : ''}`} onClick={() => onSelect(event)} aria-pressed={isSelected}>{content}</button>;
});