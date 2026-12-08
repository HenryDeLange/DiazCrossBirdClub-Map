import { ArrowLeft, LocateFixed, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import styles from './MapDrawer.module.css';

type MapDrawerProps = {
    isOpen: boolean;
    onClose: () => void;
    onBack?: () => void;
    backLabel?: string;
    label?: string;
    title: ReactNode;
    topbarAction?: ReactNode;
    headerCenter?: ReactNode;
    headerAction?: ReactNode;
    height: number;
    onHeightChange?: (height: number) => void;
    maxHeight?: string;
    minHeight?: number;
    openingDelay?: number;
    showMapCenterMarker?: boolean;
    showMapBoundsCue?: boolean;
    children: ReactNode;
}

const drawerTransitionDuration = 380;

export function MapDrawer({
    isOpen,
    onClose,
    onBack,
    backLabel,
    label,
    title,
    topbarAction,
    headerCenter,
    headerAction,
    height,
    onHeightChange,
    maxHeight = 'calc(100dvh - 1rem)',
    minHeight = 180,
    openingDelay = 0,
    showMapCenterMarker = false,
    showMapBoundsCue = false,
    children
}: Readonly<MapDrawerProps>) {
    const [isRendered, setIsRendered] = useState(isOpen);
    const [isVisible, setIsVisible] = useState(false);
    const [isSettled, setIsSettled] = useState(false);
    const [panelHeight, setPanelHeight] = useState(() => clampHeight(height, minHeight));
    const hasBeenOpenedRef = useRef(isOpen);
    const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);

    useEffect(() => {
        if (!isOpen && !hasBeenOpenedRef.current) {
            return;
        }

        if (isOpen) {
            hasBeenOpenedRef.current = true;
        }

        const resetSettledFrameId = requestAnimationFrame(() => setIsSettled(false));

        if (isOpen) {
            let visibleFrameId: number | undefined;
            let visibleTimeoutId: number | undefined;
            const renderTimeoutId = window.setTimeout(() => {
                setIsRendered(true);

                const showDrawer = () => {
                    visibleFrameId = requestAnimationFrame(() => setIsVisible(true));
                };

                if (openingDelay > 0) {
                    visibleTimeoutId = window.setTimeout(showDrawer, openingDelay);
                }
                else {
                    showDrawer();
                }
            }, 0);

            return () => {
                cancelAnimationFrame(resetSettledFrameId);
                window.clearTimeout(renderTimeoutId);
                if (visibleTimeoutId !== undefined) {
                    window.clearTimeout(visibleTimeoutId);
                }
                if (visibleFrameId !== undefined) {
                    cancelAnimationFrame(visibleFrameId);
                }
            };
        }

        const closeFrameId = requestAnimationFrame(() => setIsVisible(false));
        const timeoutId = window.setTimeout(() => setIsRendered(false), drawerTransitionDuration);

        return () => {
            cancelAnimationFrame(resetSettledFrameId);
            cancelAnimationFrame(closeFrameId);
            window.clearTimeout(timeoutId);
        };
    }, [isOpen, openingDelay]);

    useEffect(() => {
        if (!isOpen && !isRendered) {
            return;
        }

        const frameId = requestAnimationFrame(() => setPanelHeight(clampHeight(height, minHeight)));
        return () => cancelAnimationFrame(frameId);
    }, [height, isOpen, isRendered, minHeight]);

    const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startHeight: panelHeight
        };
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
            return;
        }

        const nextHeight = drag.startHeight + drag.startY - event.clientY;
        if (nextHeight < minHeight) {
            dragRef.current = null;
            event.currentTarget.releasePointerCapture(event.pointerId);
            setPanelHeight(drag.startHeight);
            onHeightChange?.(drag.startHeight);
            onClose();
            return;
        }

        const clampedHeight = clampHeight(nextHeight, minHeight);
        setPanelHeight(clampedHeight);
        onHeightChange?.(clampedHeight);
    };

    const stopDragging = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (dragRef.current?.pointerId === event.pointerId) {
            dragRef.current = null;
        }

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    };

    const handlePanelTransitionEnd = (event: React.TransitionEvent<HTMLDivElement>) => {
        if (isVisible && event.target === event.currentTarget && event.propertyName === 'transform') {
            setIsSettled(true);
        }
    };

    if (!isRendered) {
        return null;
    }

    const isBackdropVisible = isOpen || isVisible;
    const panelStyle: CSSProperties & { '--drawer-open-duration': string } = {
        height: panelHeight,
        maxHeight,
        '--drawer-open-duration': `${getDrawerOpenDuration(panelHeight)}ms`
    };

    return (
        <div className={`${styles.backdrop} ${isBackdropVisible ? styles.backdropOpen : styles.backdropClosing}`} onClick={onClose} onDoubleClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
            {showMapBoundsCue && isRendered && (
                <div className={`${styles.mapBoundsCue} ${isBackdropVisible ? styles.mapBoundsCueVisible : ''}`} aria-hidden='true' />
            )}
            {showMapCenterMarker && isOpen && (
                <div className={styles.mapCenterIndicator} aria-hidden='true' onClick={(event) => event.stopPropagation()}>
                    <div className={styles.mapCenterMarker}>
                        <LocateFixed />
                    </div>
                </div>
            )}
            <div
                className={`${styles.panel} ${showMapBoundsCue ? styles.boundsCuePanel : ''} ${isVisible ? styles.open : styles.closing} ${isSettled ? styles.settled : ''}`}
                onTransitionEnd={handlePanelTransitionEnd}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onPointerMove={(event) => event.stopPropagation()}
                onTouchStart={(event) => event.stopPropagation()}
                onWheel={(event) => event.stopPropagation()}
                style={panelStyle}
            >
                <div className={styles.topbar}>
                    <div className={styles.topbarContext}>
                        {topbarAction}
                        {!topbarAction && !onBack && <span className={styles.topbarSpacer} aria-hidden='true' />}
                        {onBack && (
                            <button type='button' className={styles.topbarButton} onClick={onBack} aria-label='Back to previous drawer' title='Back to previous drawer'>
                                <ArrowLeft className={styles.topbarIcon} />
                            </button>
                        )}
                        {onBack && backLabel && <span className={styles.topbarContextLabel} title={backLabel}>{backLabel}</span>}
                    </div>
                    <button
                        type='button'
                        className={styles.dragHandle}
                        aria-label='Resize drawer'
                        title='Resize drawer'
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={stopDragging}
                        onPointerCancel={stopDragging}
                    >
                        <span className={styles.dragBar} aria-hidden='true' />
                    </button>
                    <button type='button' className={`${styles.topbarButton} ${styles.close}`} onClick={onClose} aria-label='Close drawer' title='Close drawer'>
                        <X className={`${styles.topbarIcon} ${styles.closeIcon}`} />
                    </button>
                </div>
                <div className={`${styles.header}${headerCenter != null ? ` ${styles.headerWithCenter}` : ''}`}>
                    {headerCenter != null ? (
                        <>
                            <div className={styles.headerTitle}>
                                {label && <div className={styles.label}>{label}</div>}
                                <div className={styles.title}>{title}</div>
                            </div>
                            <div className={styles.headerCenter}>{headerCenter}</div>
                            <div className={styles.headerRight}>{headerAction}</div>
                        </>
                    ) : (
                        <>
                            <div>
                                {label && <div className={styles.label}>{label}</div>}
                                <div className={styles.title}>{title}</div>
                            </div>
                            {headerAction}
                        </>
                    )}
                </div>
                <div className={styles.body}>
                    {children}
                </div>
            </div>
        </div>
    );
}

function clampHeight(value: number, minHeight: number): number {
    const viewportMaxHeight = typeof window === 'undefined' ? value : Math.max(minHeight, getViewportHeight() - 8);
    return Math.min(Math.max(value, minHeight), viewportMaxHeight);
}

function getDrawerOpenDuration(height: number): number {
    return Math.min(590, Math.max(430, Math.round(390 + height * 0.25)));
}

function getViewportHeight(): number {
    const visualViewportHeight = window.visualViewport?.height;
    return Math.round(visualViewportHeight && visualViewportHeight > 0
        ? visualViewportHeight
        : document.documentElement.clientHeight || window.innerHeight);
}
