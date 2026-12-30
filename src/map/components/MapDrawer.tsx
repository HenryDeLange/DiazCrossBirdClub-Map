import { ArrowLeft, LocateFixed, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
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
const resizeKeyStep = 24;
const resizePageStep = 120;
const swipeStartDistance = 6;
const swipeFlickWindow = 120;
const swipeFlickDistance = 40;
const swipeFlickVelocity = 0.5;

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
    const [isDragging, setIsDragging] = useState(false);
    const [panelHeight, setPanelHeight] = useState(() => clampHeight(height, minHeight));
    const hasBeenOpenedRef = useRef(isOpen);
    const panelRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
    const heightPublishFrameRef = useRef<number | null>(null);
    const pendingHeightRef = useRef<number | null>(null);
    const previouslyFocusedRef = useRef<HTMLElement | null>(null);
    const titleId = useId();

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

    useEffect(() => {
        if (isOpen && isRendered) {
            if (previouslyFocusedRef.current === null && document.activeElement instanceof HTMLElement) {
                previouslyFocusedRef.current = document.activeElement;
            }
            panelRef.current?.focus({ preventScroll: true });
            return;
        }

        if (!isRendered && previouslyFocusedRef.current) {
            const previous = previouslyFocusedRef.current;
            previouslyFocusedRef.current = null;
            const focusIsInAnotherDialog = document.querySelector('[role="dialog"]')?.contains(document.activeElement);
            if (previous.isConnected && !focusIsInAnotherDialog) {
                previous.focus({ preventScroll: true });
            }
        }
    }, [isOpen, isRendered]);

    useEffect(() => {
        if (!isOpen || !isRendered) {
            return;
        }

        const panel = panelRef.current;
        if (!panel) {
            return;
        }

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') {
                return;
            }

            const focusable = getFocusableElements(panel);
            if (focusable.length === 0) {
                event.preventDefault();
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement;
            if (event.shiftKey) {
                if (active === panel || active === first || !panel.contains(active)) {
                    event.preventDefault();
                    last.focus();
                }
            }
            else if (active === panel || active === last || !panel.contains(active)) {
                event.preventDefault();
                first.focus();
            }
        };

        panel.addEventListener('keydown', onKeyDown);
        return () => panel.removeEventListener('keydown', onKeyDown);
    }, [isOpen, isRendered]);

    useEffect(() => () => {
        if (heightPublishFrameRef.current !== null) {
            cancelAnimationFrame(heightPublishFrameRef.current);
        }
    }, []);

    useEffect(() => {
        const panel = panelRef.current;
        if (!isOpen || !isRendered || !panel) {
            return;
        }

        type Swipe = {
            kind: 'touch' | 'pointer';
            id: number;
            startX: number;
            startY: number;
            offset: number;
            active: boolean;
            samples: { y: number; time: number }[];
        };
        let swipe: Swipe | null = null;
        panel.style.removeProperty('--drawer-swipe-transform');

        const resetSwipe = () => {
            panel.classList.remove(styles.swiping);
            panel.style.removeProperty('--drawer-swipe-transform');
            swipe = null;
        };

        const beginSwipe = (kind: Swipe['kind'], id: number, x: number, y: number, time: number, target: EventTarget | null) => {
            if (!(target instanceof Element)
                || target.closest(`.${styles.dragHandle}, input, select, textarea, button, a, [role="button"], [role="slider"], [contenteditable]:not([contenteditable="false"]), [data-drawer-swipe-ignore]`)
                || hasScrollableContentAbove(target, panel)) {
                return;
            }

            swipe = { kind, id, startX: x, startY: y, offset: 0, active: false, samples: [{ y, time }] };
        };

        const moveSwipe = (x: number, y: number, time: number, event: Event) => {
            if (!swipe) {
                return;
            }

            const deltaX = x - swipe.startX;
            const deltaY = y - swipe.startY;
            if (!swipe.active) {
                if (Math.abs(deltaX) > swipeStartDistance && Math.abs(deltaX) > Math.abs(deltaY)
                    || deltaY < -swipeStartDistance) {
                    swipe = null;
                    return;
                }
                if (deltaY < swipeStartDistance || deltaY <= Math.abs(deltaX)) {
                    return;
                }
                if (!event.cancelable) {
                    swipe = null;
                    return;
                }

                swipe.active = true;
                panel.classList.add(styles.swiping);
                if (swipe.kind === 'pointer') {
                    panel.setPointerCapture(swipe.id);
                }
            }

            event.preventDefault();
            swipe.offset = Math.max(0, deltaY);
            panel.style.setProperty('--drawer-swipe-transform', `translateY(${swipe.offset}px)`);
            recordSwipeSample(swipe.samples, y, time);
        };

        const endSwipe = (y: number, time: number, cancelled: boolean) => {
            if (!swipe) {
                return;
            }

            const { active, offset, samples } = swipe;
            recordSwipeSample(samples, y, time);
            const first = samples[0];
            const elapsed = time - first.time;
            const flickDistance = y - first.y;
            const isFlick = elapsed > 0 && flickDistance >= swipeFlickDistance && flickDistance / elapsed >= swipeFlickVelocity;
            const dismissDistance = Math.max(80, Math.min(160, panel.clientHeight * 0.3));
            swipe = null;
            panel.classList.remove(styles.swiping);
            if (!cancelled && active && (offset >= dismissDistance || isFlick)) {
                onClose();
            }
            else {
                panel.style.removeProperty('--drawer-swipe-transform');
            }
        };

        const onTouchStart = (event: TouchEvent) => {
            if (event.touches.length !== 1) {
                resetSwipe();
                return;
            }
            const touch = event.touches[0];
            beginSwipe('touch', touch.identifier, touch.clientX, touch.clientY, event.timeStamp, event.target);
        };
        const onTouchMove = (event: TouchEvent) => {
            if (swipe?.kind !== 'touch') {
                return;
            }
            if (event.touches.length !== 1) {
                resetSwipe();
                return;
            }
            const touch = Array.from(event.touches).find((item) => item.identifier === swipe?.id);
            if (touch) {
                moveSwipe(touch.clientX, touch.clientY, event.timeStamp, event);
            }
        };
        const onTouchEnd = (event: TouchEvent) => {
            if (swipe?.kind !== 'touch') {
                return;
            }
            const touch = Array.from(event.changedTouches).find((item) => item.identifier === swipe?.id);
            if (touch) {
                endSwipe(touch.clientY, event.timeStamp, event.type === 'touchcancel');
            }
        };
        const onPointerDown = (event: PointerEvent) => {
            if (event.pointerType !== 'touch' && event.isPrimary && event.button === 0) {
                beginSwipe('pointer', event.pointerId, event.clientX, event.clientY, event.timeStamp, event.target);
            }
        };
        const onPointerMove = (event: PointerEvent) => {
            if (swipe?.kind === 'pointer' && swipe.id === event.pointerId) {
                moveSwipe(event.clientX, event.clientY, event.timeStamp, event);
            }
        };
        const onPointerEnd = (event: PointerEvent) => {
            if (swipe?.kind === 'pointer' && swipe.id === event.pointerId) {
                endSwipe(event.clientY, event.timeStamp, event.type !== 'pointerup');
                if (panel.hasPointerCapture(event.pointerId)) {
                    panel.releasePointerCapture(event.pointerId);
                }
            }
        };

        panel.addEventListener('touchstart', onTouchStart, { passive: true });
        panel.addEventListener('touchmove', onTouchMove, { passive: false });
        panel.addEventListener('touchend', onTouchEnd);
        panel.addEventListener('touchcancel', onTouchEnd);
        panel.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove, true);
        window.addEventListener('pointerup', onPointerEnd, true);
        window.addEventListener('pointercancel', onPointerEnd, true);
        panel.addEventListener('lostpointercapture', onPointerEnd);
        return () => {
            panel.removeEventListener('touchstart', onTouchStart);
            panel.removeEventListener('touchmove', onTouchMove);
            panel.removeEventListener('touchend', onTouchEnd);
            panel.removeEventListener('touchcancel', onTouchEnd);
            panel.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerEnd, true);
            window.removeEventListener('pointercancel', onPointerEnd, true);
            panel.removeEventListener('lostpointercapture', onPointerEnd);
            panel.classList.remove(styles.swiping);
        };
    }, [isOpen, isRendered, onClose]);

    const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startHeight: panelHeight
        };
        setIsDragging(true);
    };

    const scheduleHeightPublish = (heightValue: number) => {
        pendingHeightRef.current = heightValue;
        if (heightPublishFrameRef.current !== null) {
            return;
        }

        heightPublishFrameRef.current = requestAnimationFrame(() => {
            heightPublishFrameRef.current = null;
            const pending = pendingHeightRef.current;
            pendingHeightRef.current = null;
            if (pending !== null) {
                onHeightChange?.(pending);
            }
        });
    };

    const flushHeightPublish = () => {
        if (heightPublishFrameRef.current !== null) {
            cancelAnimationFrame(heightPublishFrameRef.current);
            heightPublishFrameRef.current = null;
        }

        const pending = pendingHeightRef.current;
        pendingHeightRef.current = null;
        if (pending !== null) {
            onHeightChange?.(pending);
        }
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) {
            return;
        }

        const nextHeight = drag.startHeight + drag.startY - event.clientY;
        const clampedHeight = clampHeight(nextHeight, minHeight);
        setPanelHeight(clampedHeight);
        scheduleHeightPublish(clampedHeight);
    };

    const stopDragging = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (dragRef.current?.pointerId === event.pointerId) {
            dragRef.current = null;
            setIsDragging(false);
            flushHeightPublish();
        }

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    };

    const handleResizeKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
        const maxHeightValue = Math.max(minHeight, getViewportHeight() - 8);
        let nextHeight: number;
        switch (event.key) {
            case 'ArrowUp':
            case 'ArrowRight':
                nextHeight = panelHeight + resizeKeyStep;
                break;
            case 'ArrowDown':
            case 'ArrowLeft':
                nextHeight = panelHeight - resizeKeyStep;
                break;
            case 'PageUp':
                nextHeight = panelHeight + resizePageStep;
                break;
            case 'PageDown':
                nextHeight = panelHeight - resizePageStep;
                break;
            case 'Home':
                nextHeight = maxHeightValue;
                break;
            case 'End':
                nextHeight = minHeight;
                break;
            default:
                return;
        }

        event.preventDefault();
        const clampedHeight = clampHeight(nextHeight, minHeight);
        setPanelHeight(clampedHeight);
        onHeightChange?.(clampedHeight);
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
    const maxHeightValue = typeof window === 'undefined' ? panelHeight : Math.max(minHeight, getViewportHeight() - 8);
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
                ref={panelRef}
                role='dialog'
                aria-modal='true'
                aria-labelledby={titleId}
                tabIndex={-1}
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
                        {!topbarAction && !onBack && !backLabel && <span className={styles.topbarSpacer} aria-hidden='true' />}
                        {onBack && (
                            <button type='button' className={styles.topbarButton} onClick={onBack} aria-label='Back to previous drawer' title='Back to previous drawer'>
                                <ArrowLeft className={styles.topbarIcon} />
                            </button>
                        )}
                        {backLabel && (
                            <span
                                className={styles.topbarContextLabel}
                                title={backLabel}
                            >
                                {backLabel}
                            </span>
                        )}
                    </div>
                    <button
                        type='button'
                        className={`${styles.dragHandle} ${isDragging ? styles.dragHandleActive : ''}`}
                        role='slider'
                        aria-label='Drawer height'
                        aria-orientation='vertical'
                        aria-valuemin={minHeight}
                        aria-valuemax={maxHeightValue}
                        aria-valuenow={Math.round(panelHeight)}
                        aria-valuetext={`${Math.round(panelHeight)} pixels`}
                        title='Resize drawer'
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={stopDragging}
                        onPointerCancel={stopDragging}
                        onLostPointerCapture={stopDragging}
                        onKeyDown={handleResizeKeyDown}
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
                                <div id={titleId} className={styles.title}>{title}</div>
                            </div>
                            <div className={styles.headerCenter}>{headerCenter}</div>
                            <div className={styles.headerRight}>{headerAction}</div>
                        </>
                    ) : (
                        <>
                            <div>
                                {label && <div className={styles.label}>{label}</div>}
                                <div id={titleId} className={styles.title}>{title}</div>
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

function getFocusableElements(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => !element.closest('[inert]') && !element.closest('[aria-hidden="true"]') && element.getClientRects().length > 0);
}

function hasScrollableContentAbove(target: Element, panel: HTMLElement): boolean {
    for (let element: Element | null = target; element && element !== panel; element = element.parentElement) {
        if (element.scrollTop > 0 && element.scrollHeight > element.clientHeight
            && /^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)) {
            return true;
        }
    }
    return false;
}

function recordSwipeSample(samples: { y: number; time: number }[], y: number, time: number): void {
    samples.push({ y, time });
    while (samples.length > 1 && time - samples[0].time > swipeFlickWindow) {
        samples.shift();
    }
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
