import { Clock3, RotateCcw, WavesArrowDown, WavesArrowUp } from 'lucide-react';
import { memo } from 'react';
import styles from './TidesPage.module.css';
import type { CurrentTideStatus } from './tidesTypes';
import { formatLevel, formatTideTime } from './tidesUtils';

type TideCurrentPanelProps = {
    currentTide: CurrentTideStatus;
    now: Date;
    nowAdjusted: boolean;
    onResetTime: () => void;
    onTimeChange: (value: Date, timeZone?: string) => void;
}

export const TideCurrentPanel = memo(function TideCurrentPanel({ currentTide, now, nowAdjusted, onResetTime, onTimeChange }: Readonly<TideCurrentPanelProps>) {
    const DirectionIcon = currentTide.incoming ? WavesArrowUp : WavesArrowDown;
    const NextTideIcon = currentTide.nextTide.high ? WavesArrowUp : WavesArrowDown;
    const followingTide = currentTide.followingTide;
    const FollowingTideIcon = followingTide?.high ? WavesArrowUp : WavesArrowDown;

    return (
        <section className={styles.tidesCurrentPanel} aria-label='Current, next, and following tide' aria-live='polite'>
            <div className={styles.tidesCurrentRow}>
                <div className={styles.tidesCurrentTime}>
                    <button
                        type='button'
                        className={styles.tidesResetTime}
                        onClick={onResetTime}
                        aria-label='Reset to current time'
                        title='Reset to current time'
                    >
                        {nowAdjusted ? <RotateCcw aria-hidden='true' /> : <Clock3 aria-hidden='true' />}
                        <div className={styles.tidesCurrentDetails}>
                            <span>{nowAdjusted ? 'Time' : 'Now'}</span>
                            <strong>{formatTideTime(now, currentTide.timeZone)}</strong>
                        </div>
                    </button>
                </div>
                <div className={`${styles.tidesCurrentDirection} ${currentTide.incoming ? styles.tidesCurrentDirectionIncoming : styles.tidesCurrentDirectionOutgoing}`}>
                    <div className={styles.tidesCurrentDetails}><span>{currentTide.incoming ? 'Incoming' : 'Outgoing'}</span><strong>{formatLevel(currentTide.level)} m</strong></div>
                    <DirectionIcon aria-hidden='true' />
                </div>
            </div>
            <div className={styles.tidesNextRow}>
                <div className={styles.tidesCurrentTime}>
                    <button
                        type='button'
                        className={styles.tidesJumpToTime}
                        onClick={() => onTimeChange(currentTide.nextTide.time, currentTide.nextTide.timeZone)}
                        aria-label={`Show next tide at ${formatTideTime(currentTide.nextTide.time, currentTide.nextTide.timeZone)} on graph`}
                        title='Show next tide on graph'
                    >
                        <Clock3 aria-hidden='true' />
                        <div className={styles.tidesCurrentDetails}><span>Next</span><strong>{formatTideTime(currentTide.nextTide.time, currentTide.nextTide.timeZone)}</strong></div>
                    </button>
                </div>
                <div className={`${styles.tidesNextTide} ${currentTide.nextTide.high ? styles.tidesCurrentDirectionIncoming : styles.tidesCurrentDirectionOutgoing}`}>
                    <div className={styles.tidesCurrentDetails}><span>{currentTide.nextTide.high ? 'High' : 'Low'}</span><strong>{formatLevel(currentTide.nextTide.level)} m</strong></div>
                    <NextTideIcon aria-hidden='true' />
                </div>
            </div>
            {followingTide && (
                <div className={styles.tidesFollowingRow}>
                    <div className={styles.tidesCurrentTime}>
                        <button
                            type='button'
                            className={styles.tidesJumpToTime}
                            onClick={() => onTimeChange(followingTide.time, followingTide.timeZone)}
                            aria-label={`Show following tide at ${formatTideTime(followingTide.time, followingTide.timeZone)} on graph`}
                            title='Show following tide on graph'
                        >
                            <Clock3 aria-hidden='true' />
                            <div className={styles.tidesCurrentDetails}><span>Following</span><strong>{formatTideTime(followingTide.time, followingTide.timeZone)}</strong></div>
                        </button>
                    </div>
                    <div className={`${styles.tidesNextTide} ${followingTide.high ? styles.tidesCurrentDirectionIncoming : styles.tidesCurrentDirectionOutgoing}`}>
                        <div className={styles.tidesCurrentDetails}><span>{followingTide.high ? 'High' : 'Low'}</span><strong>{formatLevel(followingTide.level)} m</strong></div>
                        <FollowingTideIcon aria-hidden='true' />
                    </div>
                </div>
            )}
        </section>
    );
});