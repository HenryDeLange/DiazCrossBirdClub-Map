import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

type VirtualizedGridProps<T> = {
    items: readonly T[];
    scrollElementRef: RefObject<HTMLElement | null>;
    layout: 'species' | 'observations' | 'photos';
    className: string;
    rowClassName: string;
    minItemWidth: number;
    gap: number;
    estimateRowSize?: number | ((columnWidth: number) => number);
    getItemKey: (item: T, index: number) => string | number;
    renderItem: (item: T, index: number) => ReactNode;
}

export function VirtualizedGrid<T>({
    items,
    scrollElementRef,
    layout,
    className,
    rowClassName,
    minItemWidth,
    gap,
    estimateRowSize,
    getItemKey,
    renderItem
}: Readonly<VirtualizedGridProps<T>>) {
    const canvasRef = useRef<HTMLDivElement | null>(null);
    const [containerWidth, setContainerWidth] = useState(0);
    const [viewportWidth, setViewportWidth] = useState(0);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }

        const updateSize = () => {
            setContainerWidth(canvas.clientWidth);
            setViewportWidth(window.innerWidth);
        };
        const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateSize);
        resizeObserver?.observe(canvas);
        window.addEventListener('resize', updateSize);
        updateSize();

        return () => {
            resizeObserver?.disconnect();
            window.removeEventListener('resize', updateSize);
        };
    }, []);

    const columns = getColumnCount(layout, containerWidth, viewportWidth, minItemWidth, gap);
    const rowCount = Math.ceil(items.length / columns);
    const rowGap = layout === 'species' && viewportWidth > 0 && viewportWidth <= 820 ? 12 : gap;
    const columnWidth = containerWidth > 0
        ? Math.max(0, (containerWidth - rowGap * (columns - 1)) / columns)
        : minItemWidth;
    // TanStack Virtual returns a mutable API object that React Compiler cannot memoize safely.
    // eslint-disable-next-line react-hooks/incompatible-library
    const rowVirtualizer = useVirtualizer({
        count: rowCount,
        getScrollElement: () => scrollElementRef.current,
        // Rows are keyed by position, not by their first item: rows are structurally
        // uniform (square media + short text), and position keys keep measured row
        // heights valid when items are inserted or re-sorted above the viewport.
        getItemKey: (rowIndex) => rowIndex,
        estimateSize: () => {
            if (typeof estimateRowSize === 'function') {
                return estimateRowSize(columnWidth);
            }
            if (typeof estimateRowSize === 'number') {
                return estimateRowSize;
            }
            return Math.max(minItemWidth, columnWidth) + rowGap;
        },
        overscan: 1
    });

    // A column change regroups every row, so measured heights no longer apply.
    useEffect(() => {
        rowVirtualizer.measure();
    }, [columns, rowVirtualizer]);

    // Fetching more items must not discard measured heights (the default
    // measure() clears the cache, leaving rows at estimates until they are
    // scrolled out of view and remounted). Keep measurements, letting only
    // genuinely new rows fall back to the estimate.
    useEffect(() => {
        rowVirtualizer.measure({ keepMeasured: true });
    }, [items, rowVirtualizer]);

    // Keep the item at the top of the viewport in place when items or columns
    // change (e.g. a fetched page re-sorts the list). Anchor by item key rather
    // than row key, since insertions shift which items start each row.
    // The anchor is refreshed on every scroll event (not just at render time)
    // so a restore always targets the viewport's current position, even if the
    // user scrolled since the last render.
    const anchorRef = useRef<{ key: string | number; withinRowOffset: number } | null>(null);
    const previousLayoutRef = useRef<{ items: readonly T[]; columns: number }>({ items, columns });
    const itemsRef = useRef(items);
    itemsRef.current = items;

    const recordScrollAnchor = useCallback(() => {
        const scrollElement = scrollElementRef.current;
        const currentItems = itemsRef.current;
        if (scrollElement === null || scrollElement.scrollTop <= 0 || currentItems.length === 0) {
            anchorRef.current = null;
            return;
        }
        const row = rowVirtualizer.getVirtualItems().find((virtualRow) => scrollElement.scrollTop < virtualRow.end);
        if (row === undefined) {
            anchorRef.current = null;
            return;
        }
        const firstItemIndex = row.index * columns;
        const item = currentItems[firstItemIndex];
        anchorRef.current = item === undefined
            ? null
            : {
                key: getItemKey(item, firstItemIndex),
                withinRowOffset: Math.max(0, scrollElement.scrollTop - row.start)
            };
    }, [columns, getItemKey, rowVirtualizer, scrollElementRef]);

    useEffect(() => {
        const scrollElement = scrollElementRef.current;
        if (scrollElement === null) {
            return;
        }
        scrollElement.addEventListener('scroll', recordScrollAnchor, { passive: true });
        return () => scrollElement.removeEventListener('scroll', recordScrollAnchor);
    }, [recordScrollAnchor, scrollElementRef]);

    useLayoutEffect(() => {
        const previous = previousLayoutRef.current;
        const layoutChanged = previous.items !== items || previous.columns !== columns;
        const sameOrder = previous.columns === columns
            && previous.items !== items
            && isSameOrderUpdate(previous.items, items, getItemKey);
        previousLayoutRef.current = { items, columns };
        if (!layoutChanged) {
            recordScrollAnchor();
            return;
        }

        // Measure the newly rendered rows before computing any restore target;
        // otherwise the virtualizer snapshot still holds estimates for rows
        // that were off-screen during the previous render.
        rowVirtualizer.measure({ keepMeasured: true });

        if (sameOrder) {
            // Items kept their positions (a page appended below, or in-place
            // detail updates like GBIF names arriving). Nothing above the
            // viewport moved, so leave the scroll position untouched — writing
            // a restore target here, even a correct one, made the scrollbar
            // jump when a fetched update landed.
            return;
        }

        restoreScrollAnchor();
        recordScrollAnchor();

        function restoreScrollAnchor() {
            const anchor = anchorRef.current;
            const scrollElement = scrollElementRef.current;
            if (anchor === null || items.length === 0 || scrollElement === null) {
                return;
            }
            const newIndex = items.findIndex((item, index) => getItemKey(item, index) === anchor.key);
            if (newIndex < 0) {
                return;
            }
            const offset = rowVirtualizer.getOffsetForIndex(Math.floor(newIndex / columns), 'start')?.[0];
            if (offset === undefined) {
                return;
            }
            // Only write when the anchor actually drifted out of place. On a
            // plain append the anchor item still sits exactly where the
            // viewport left it, and writing back a target computed from the
            // virtualizer snapshot (which can be off by a measurement delta)
            // is what made the scrollbar jump when a fetched page landed.
            if (Math.abs(scrollElement.scrollTop - (offset + anchor.withinRowOffset)) > 1) {
                rowVirtualizer.scrollToOffset(offset + anchor.withinRowOffset, { behavior: 'instant' });
            }
        }

    }, [columns, getItemKey, items, recordScrollAnchor, rowVirtualizer, scrollElementRef]);

    return (
        <div ref={canvasRef} className={className} style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const firstItemIndex = virtualRow.index * columns;
                const rowItems = items.slice(firstItemIndex, firstItemIndex + columns);
                return (
                    <div
                        key={virtualRow.key}
                        ref={rowVirtualizer.measureElement}
                        data-index={virtualRow.index}
                        className={rowClassName}
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            display: 'grid',
                            width: '100%',
                            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                            gap: rowGap,
                            transform: `translateY(${virtualRow.start}px)`
                        }}
                    >
                        {rowItems.map((item, index) => {
                            const itemIndex = firstItemIndex + index;
                            return <div key={getItemKey(item, itemIndex)}>{renderItem(item, itemIndex)}</div>;
                        })}
                    </div>
                );
            })}
        </div>
    );
}

// True when both lists keep the same item keys at the same positions for
// their common prefix (an appended page, trimmed tail, or in-place detail
// updates): no item moved, so the scroll position needs no correction.
function isSameOrderUpdate<T>(
    previousItems: readonly T[],
    nextItems: readonly T[],
    getItemKey: (item: T, index: number) => string | number
): boolean {
    const sharedLength = Math.min(previousItems.length, nextItems.length);
    for (let index = 0; index < sharedLength; index++) {
        if (getItemKey(previousItems[index], index) !== getItemKey(nextItems[index], index)) {
            return false;
        }
    }
    return true;
}

function getColumnCount(
    layout: 'species' | 'observations' | 'photos',
    containerWidth: number,
    viewportWidth: number,
    minItemWidth: number,
    gap: number
): number {
    if (layout === 'species') {
        if (viewportWidth <= 219) {
            return 1;
        }
        if (viewportWidth <= 820) {
            return 2;
        }
    }

    return Math.max(1, Math.floor((containerWidth + gap) / (minItemWidth + gap)));
}
