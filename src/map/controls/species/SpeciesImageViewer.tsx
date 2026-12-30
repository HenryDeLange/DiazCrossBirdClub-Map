import { ArrowLeft, ChevronLeft, ChevronRight, Copyright, ExternalLink, Hd, Image as ImageIcon, ImageDown, LayoutGrid, MapPin, Pause, Play, RotateCcw, Volume2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { SpeciesMapLayerButton } from './SpeciesCardActions';
import type { ActiveSpeciesLayer, SpeciesImage, SpeciesLayerSelection } from './types';
import { VirtualizedGrid } from './VirtualizedGrid';
import styles from './SpeciesImageGallery.module.css';

type SpeciesImageViewerProps = {
    images: readonly SpeciesImage[];
    imageIndex: number;
    imageAlt: string;
    species: SpeciesLayerSelection;
    onShowSpeciesLayer: (selection: SpeciesLayerSelection) => void;
    activeSpeciesLayer: ActiveSpeciesLayer | null;
    onClearSpeciesLayer: () => void;
    additionalImagesLoading: boolean;
    hasMoreImages: boolean;
    loadingMoreImages: boolean;
    loopNavigation: boolean;
    onLoadMoreImages?: () => Promise<number>;
    onSelectImage: (index: number) => void;
    onClose: () => void;
}

type Point = {
    x: number;
    y: number;
}

type PinchStart = {
    distance: number;
    zoom: number;
}

type ViewMode = 'single' | 'grid';

const minimumZoom = 1;
const maximumZoom = 5;
const minimumSwipeDistance = 56;
const swipeTransitionDuration = 180;

export function SpeciesImageViewer({
    images,
    imageIndex,
    imageAlt,
    species,
    onShowSpeciesLayer,
    activeSpeciesLayer,
    onClearSpeciesLayer,
    additionalImagesLoading,
    hasMoreImages,
    loadingMoreImages,
    loopNavigation,
    onLoadMoreImages,
    onSelectImage,
    onClose
}: Readonly<SpeciesImageViewerProps>) {
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
    const [isOriginalImage, setIsOriginalImage] = useState(false);
    const [swipeOffset, setSwipeOffset] = useState(0);
    const [isSwipeSettling, setIsSwipeSettling] = useState(false);
    const [viewMode, setViewMode] = useState<ViewMode>('single');
    const [loadedImages, setLoadedImages] = useState<ReadonlySet<string>>(() => new Set());
    const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
    const dialogRef = useRef<HTMLElement | null>(null);
    const openerRef = useRef<HTMLElement | null>(null);
    const viewModeRef = useRef<ViewMode>('single');
    const navigateRef = useRef<{ showPrevious: () => void; showNext: () => Promise<void> } | null>(null);
    const historyEntryRef = useRef(false);
    const onCloseRef = useRef(onClose);
    const pointersRef = useRef(new Map<number, Point>());
    const pinchStartRef = useRef<PinchStart | null>(null);
    const dragStartRef = useRef<{ point: Point; pan: Point } | null>(null);
    const swipeAxisRef = useRef<'horizontal' | 'vertical' | null>(null);
    const swipeTransitionRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
    const swipeActionRef = useRef<'next' | 'previous' | 'settle' | null>(null);
    const zoomRef = useRef(zoom);
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const gridViewportRef = useRef<HTMLDivElement | null>(null);
    const imageRef = useRef<HTMLImageElement | null>(null);
    const image = images[imageIndex];

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (!historyEntryRef.current) {
            const currentState = window.history.state;
            const state = typeof currentState === 'object' && currentState !== null ? currentState : {};
            window.history.pushState({ ...state, speciesImageViewer: true }, '', window.location.href);
            historyEntryRef.current = true;
        }
        dialogRef.current?.focus();

        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        const handlePopState = () => {
            if (!historyEntryRef.current) {
                return;
            }
            historyEntryRef.current = false;
            onCloseRef.current();
        };

        const closeFromUser = () => {
            if (historyEntryRef.current) {
                historyEntryRef.current = false;
                window.history.back();
            }
            onCloseRef.current();
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                closeFromUser();
                return;
            }

            if (event.key === 'Tab') {
                const dialog = dialogRef.current;
                if (!dialog) {
                    return;
                }
                const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
                    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                )).filter((element) => element.getClientRects().length > 0);
                if (focusable.length === 0) {
                    event.preventDefault();
                    dialog.focus();
                    return;
                }
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                const active = document.activeElement;
                if (event.shiftKey) {
                    if (active === dialog || active === first || !dialog.contains(active)) {
                        event.preventDefault();
                        last.focus();
                    }
                } else if (active === dialog || active === last || !dialog.contains(active)) {
                    event.preventDefault();
                    first.focus();
                }
                return;
            }

            if (
                (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                && viewModeRef.current === 'single'
                && !(event.target instanceof Element
                    && event.target.closest('button, a, input, select, textarea, [contenteditable="true"]'))
            ) {
                event.preventDefault();
                if (event.key === 'ArrowLeft') {
                    navigateRef.current?.showPrevious();
                } else {
                    void navigateRef.current?.showNext();
                }
            }
        };

        window.addEventListener('popstate', handlePopState);
        window.addEventListener('keydown', handleKeyDown, true);

        return () => {
            if (swipeTransitionRef.current !== null) {
                window.clearTimeout(swipeTransitionRef.current);
            }
            window.removeEventListener('popstate', handlePopState);
            window.removeEventListener('keydown', handleKeyDown, true);
            document.body.style.overflow = previousOverflow;
            // Restore focus to the element that opened the viewer, if it
            // is still mounted (the previous thumbnail-ref restore could
            // point at an unmounted element).
            if (openerRef.current?.isConnected) {
                openerRef.current.focus();
            }
            openerRef.current = null;
        };
    }, []);

    const clampPan = useCallback((nextPan: Point, nextZoom: number): Point => {
        const viewport = viewportRef.current;
        const imageElement = imageRef.current;
        if (!viewport || !imageElement) {
            return { x: 0, y: 0 };
        }

        const imageStyle = window.getComputedStyle(imageElement);
        const viewportBounds = viewport.getBoundingClientRect();
        const maxX = Math.max(0, (Number.parseFloat(imageStyle.width) * nextZoom - viewportBounds.width) / 2);
        const maxY = Math.max(0, (Number.parseFloat(imageStyle.height) * nextZoom - viewportBounds.height) / 2);
        return {
            x: Math.max(-maxX, Math.min(maxX, nextPan.x)),
            y: Math.max(-maxY, Math.min(maxY, nextPan.y))
        };
    }, []);

    const changeZoom = useCallback((value: number) => {
        const nextZoom = Math.min(maximumZoom, Math.max(minimumZoom, value));
        zoomRef.current = nextZoom;
        setZoom(nextZoom);
        setPan((current) => nextZoom === minimumZoom ? { x: 0, y: 0 } : clampPan(current, nextZoom));
    }, [clampPan]);

    const handleWheel = useCallback((event: globalThis.WheelEvent) => {
        event.preventDefault();
        changeZoom(zoomRef.current + (event.deltaY < 0 ? 0.25 : -0.25));
    }, [changeZoom]);

    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) {
            return;
        }

        viewport.addEventListener('wheel', handleWheel, { passive: false });
        return () => viewport.removeEventListener('wheel', handleWheel);
    }, [handleWheel]);

    useEffect(() => {
        const gridViewport = gridViewportRef.current;
        if (viewMode !== 'grid' || !gridViewport) {
            return;
        }

        const handleGridWheel = (event: globalThis.WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const deltaMultiplier = event.deltaMode === globalThis.WheelEvent.DOM_DELTA_LINE
                ? 16
                : event.deltaMode === globalThis.WheelEvent.DOM_DELTA_PAGE
                    ? gridViewport.clientHeight
                    : 1;
            gridViewport.scrollTop += event.deltaY * deltaMultiplier;
        };

        gridViewport.addEventListener('wheel', handleGridWheel, { passive: false });
        return () => gridViewport.removeEventListener('wheel', handleGridWheel);
    }, [viewMode]);

    function clearSwipeTransition() {
        if (swipeTransitionRef.current !== null) {
            window.clearTimeout(swipeTransitionRef.current);
            swipeTransitionRef.current = null;
        }
    }

    function selectImage(index: number) {
        clearSwipeTransition();
        onSelectImage(index);
        setViewMode('single');
        changeZoom(1);
        setPan({ x: 0, y: 0 });
        setIsOriginalImage(false);
        setSwipeOffset(0);
        setIsSwipeSettling(false);
        swipeActionRef.current = null;
        swipeAxisRef.current = null;
    }

    function showPrevious() {
        if (imageIndex > 0) {
            selectImage(imageIndex - 1);
        } else if (loopNavigation && images.length > 1) {
            selectImage(images.length - 1);
        }
    }

    async function showNext() {
        if (imageIndex < images.length - 1) {
            selectImage(imageIndex + 1);
        } else if (loopNavigation && images.length > 1) {
            selectImage(0);
        } else if (hasMoreImages && !loadingMoreImages && onLoadMoreImages) {
            const addedImages = await onLoadMoreImages();
            if (addedImages > 0) {
                selectImage(imageIndex + 1);
            }
        }
    }

    // Keep the mount-time key handler reading the latest navigation
    // closures; this hook must stay above the early return below.
    useEffect(() => {
        viewModeRef.current = viewMode;
        navigateRef.current = { showPrevious, showNext };
    });

    if (!image) {
        return null;
    }

    const isAudio = image.kind === 'audio';
    const largeImageUrl = image.largeUrl ?? image.fullUrl;
    const currentImageUrl = resolveFallbackImageUrl(image, isOriginalImage, failedImages);
    const canToggleImageSize = largeImageUrl !== image.fullUrl;
    const hasImageCredits = Boolean(
        image.attribution
        || image.credits?.rightsHolder
        || image.credits?.license
    );
    const isImageLoading = !isAudio
        && currentImageUrl !== null
        && !failedImages.has(currentImageUrl)
        && !loadedImages.has(currentImageUrl);
    const canNavigatePrevious = loopNavigation ? images.length > 1 : imageIndex > 0;
    const canNavigateNext = loopNavigation ? images.length > 1 : imageIndex < images.length - 1;
    const hasImageNavigation = images.length > 1 || hasMoreImages;
    const externalUrl = species.externalUrl
        ?? (species.gbifTaxonKey ? `https://www.gbif.org/species/${species.gbifTaxonKey}` : undefined);
    const externalLinkLabel = externalUrl?.includes('/occurrence/')
        || externalUrl?.includes('/observations/')
        ? `Open ${species.displayName} observation record`
        : `Open ${species.displayName} external taxon page`;
    const externalLinkTitle = externalUrl?.includes('/occurrence/')
        || externalUrl?.includes('/observations/')
        ? `Open ${species.displayName} observation record`
        : `Open ${species.displayName} taxon page`;
    const previousImage = canNavigatePrevious
        ? images[(imageIndex - 1 + images.length) % images.length]
        : null;
    const nextImage = canNavigateNext
        ? images[(imageIndex + 1) % images.length]
        : null;
    const imageSlides = [
        ...(previousImage ? [{ image: previousImage, position: 'previous' as const }] : []),
        { image, position: 'current' as const },
        ...(nextImage ? [{ image: nextImage, position: 'next' as const }] : [])
    ];

    const finishSwipeTransition = () => {
        clearSwipeTransition();
        const action = swipeActionRef.current;
        swipeActionRef.current = null;
        if (action === 'next') {
            void showNext();
        } else if (action === 'previous') {
            showPrevious();
        } else if (action === 'settle') {
            setIsSwipeSettling(false);
        }
    };

    const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
        if (isSwipeSettling || (event.pointerType === 'mouse' && event.button !== 0)) {
            return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = { x: event.clientX, y: event.clientY };
        pointersRef.current.set(event.pointerId, point);
        if (pointersRef.current.size === 2) {
            const [first, second] = [...pointersRef.current.values()];
            pinchStartRef.current = { distance: Math.max(getDistance(first, second), 1), zoom: zoomRef.current };
            dragStartRef.current = null;
            swipeAxisRef.current = null;
            setSwipeOffset(0);
        } else if (pointersRef.current.size === 1) {
            dragStartRef.current = { point, pan };
            swipeAxisRef.current = null;
            setSwipeOffset(0);
        }
    };

    const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
        if (!pointersRef.current.has(event.pointerId)) {
            return;
        }

        pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointersRef.current.size >= 2 && pinchStartRef.current) {
            const [first, second] = [...pointersRef.current.values()];
            changeZoom(pinchStartRef.current.zoom * getDistance(first, second) / pinchStartRef.current.distance);
            return;
        }

        if (zoomRef.current > minimumZoom && dragStartRef.current) {
            setPan(clampPan({
                x: dragStartRef.current.pan.x + event.clientX - dragStartRef.current.point.x,
                y: dragStartRef.current.pan.y + event.clientY - dragStartRef.current.point.y
            }, zoomRef.current));
            return;
        }

        if (pointersRef.current.size === 1 && dragStartRef.current) {
            const deltaX = event.clientX - dragStartRef.current.point.x;
            const deltaY = event.clientY - dragStartRef.current.point.y;
            if (
                swipeAxisRef.current === null
                && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 8
            ) {
                swipeAxisRef.current = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical';
            }
            if (swipeAxisRef.current === 'horizontal') {
                setSwipeOffset(deltaX);
            }
        }
    };

    const handlePointerEnd = (event: PointerEvent<HTMLDivElement>, allowSwipe: boolean) => {
        if (!pointersRef.current.has(event.pointerId)) {
            return;
        }

        const dragStart = dragStartRef.current;
        const wasSinglePointer = pointersRef.current.size === 1;
        const wasPinching = pinchStartRef.current !== null || pointersRef.current.size > 1;
        let swipeDirection: 'next' | 'previous' | null = null;
        if (
            allowSwipe
            && wasSinglePointer
            && !wasPinching
            && !isAudio
            && zoomRef.current <= minimumZoom
            && (canNavigatePrevious || canNavigateNext)
            && swipeAxisRef.current !== 'vertical'
            && dragStart
        ) {
            const deltaX = event.clientX - dragStart.point.x;
            const deltaY = event.clientY - dragStart.point.y;
            if (Math.abs(deltaX) >= minimumSwipeDistance && Math.abs(deltaX) > Math.abs(deltaY)) {
                const direction = deltaX < 0 ? 'next' : 'previous';
                if (direction === 'next' ? canNavigateNext : canNavigatePrevious) {
                    swipeDirection = direction;
                }
            }
        }

        pointersRef.current.delete(event.pointerId);
        pinchStartRef.current = null;
        const remainingPointer = [...pointersRef.current.values()][0];
        dragStartRef.current = remainingPointer ? { point: remainingPointer, pan } : null;
        swipeAxisRef.current = null;

        if (swipeDirection) {
            clearSwipeTransition();
            swipeActionRef.current = swipeDirection;
            const viewportWidth = viewportRef.current?.clientWidth ?? minimumSwipeDistance;
            setIsSwipeSettling(true);
            setSwipeOffset(swipeDirection === 'next' ? -viewportWidth : viewportWidth);
            swipeTransitionRef.current = window.setTimeout(() => {
                swipeTransitionRef.current = null;
                finishSwipeTransition();
            }, swipeTransitionDuration + 100);
        } else if (Math.abs(swipeOffset) > 0) {
            clearSwipeTransition();
            swipeActionRef.current = 'settle';
            setIsSwipeSettling(true);
            setSwipeOffset(0);
            swipeTransitionRef.current = window.setTimeout(() => {
                swipeTransitionRef.current = null;
                finishSwipeTransition();
            }, swipeTransitionDuration + 100);
        }
    };

    const closeFromButton = () => {
        if (historyEntryRef.current) {
            historyEntryRef.current = false;
            window.history.back();
        }
        onCloseRef.current();
    };

    return createPortal(
        <div
            className={styles.backdrop}
            onClick={(event) => {
                if (event.target === event.currentTarget) {
                    closeFromButton();
                }
            }}
        >
            <section
                ref={dialogRef}
                className={styles.dialog}
                onClick={(event) => {
                    if (event.detail === 0 || !(event.target instanceof Element)) {
                        return;
                    }
                    const button = event.target.closest('button');
                    if (button && event.currentTarget.contains(button)) {
                        button.blur();
                    }
                }}
                role='dialog'
                aria-modal='true'
                aria-label={`${isAudio ? 'Audio' : 'Image'} of ${imageAlt}`}
                tabIndex={-1}
            >
                <header className={styles.viewerHeader}>
                    <div className={styles.viewerHeaderLeading}>
                        <button
                            type='button'
                            className={styles.headerButton}
                            aria-label='Back'
                            title='Back'
                            onClick={closeFromButton}
                        >
                            <ArrowLeft aria-hidden='true' />
                        </button>
                        <span className={styles.viewerTitle} title={imageAlt}>{imageAlt}</span>
                    </div>
                    <div className={styles.viewerHeaderActions}>
                        {(images.length > 1 || hasMoreImages) && (
                            <button
                                type='button'
                                className={styles.headerButton}
                                aria-label={viewMode === 'single' ? 'Show image grid' : 'Show single image'}
                                title={viewMode === 'single' ? 'Show image grid' : 'Show single image'}
                                onClick={() => {
                                    if (viewMode === 'single') {
                                        setViewMode('grid');
                                        if (hasMoreImages && !loadingMoreImages) {
                                            void onLoadMoreImages?.();
                                        }
                                    } else {
                                        setViewMode('single');
                                    }
                                }}
                            >
                                {viewMode === 'single' ? <LayoutGrid aria-hidden='true' /> : <ImageIcon aria-hidden='true' />}
                            </button>
                        )}
                        <button
                            type='button'
                            className={styles.headerButton}
                            aria-label='Close image viewer'
                            title='Close image viewer'
                            onClick={closeFromButton}
                        >
                            <X aria-hidden='true' />
                        </button>
                    </div>
                </header>
                {viewMode === 'grid' ? (
                    <div
                        ref={gridViewportRef}
                        className={styles.gridViewport}
                        role='list'
                        aria-label={image.source === 'gbif' ? `Photo grid of ${imageAlt}` : `${images.length} images of ${imageAlt}`}
                        onScroll={(event) => {
                            const viewport = event.currentTarget;
                            if (
                                hasMoreImages
                                && !loadingMoreImages
                                && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 320
                            ) {
                                void onLoadMoreImages?.();
                            }
                        }}
                    >
                        <VirtualizedGrid
                            items={images}
                            scrollElementRef={gridViewportRef}
                            layout='photos'
                            className={styles.gridCanvas}
                            rowClassName={styles.gridRow}
                            minItemWidth={128}
                            gap={9}
                            getItemKey={(gridImage) => gridImage.id}
                            renderItem={(gridImage, index) => (
                                <span
                                    role='listitem'
                                    aria-posinset={index + 1}
                                    aria-setsize={images.length}
                                    style={{ display: 'block' }}
                                >
                                    <button
                                        type='button'
                                        className={`${styles.gridImageButton} ${index === imageIndex ? styles.selectedGridImage : ''}`}
                                        aria-label={image.source === 'gbif'
                                            ? `View photo ${index + 1} of ${images.length}`
                                            : `View image ${index + 1} of ${images.length}`}
                                        aria-current={index === imageIndex || undefined}
                                        onClick={() => selectImage(index)}
                                    >
                                        {gridImage.kind === 'audio' ? (
                                            <span className={styles.gridAudioIconFrame}>
                                                <Volume2 aria-hidden='true' />
                                            </span>
                                        ) : (
                                            <img src={gridImage.thumbnailUrl} alt='' loading='lazy' decoding='async' />
                                        )}
                                        {gridImage.labels.length > 0 && (
                                            <span className={styles.gridLabels}>{gridImage.labels.slice(0, 2).join(', ')}</span>
                                        )}
                                    </button>
                                </span>
                            )}
                        />
                        {(loadingMoreImages || additionalImagesLoading) && (
                            <div className={styles.gridLoading} role='status' aria-label='Loading more photos'>
                                <ImageDown className={styles.loadingIcon} aria-hidden='true' />
                            </div>
                        )}
                    </div>
                ) : (
                    <div
                        ref={viewportRef}
                        className={styles.viewport}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={(event) => handlePointerEnd(event, true)}
                        onPointerCancel={(event) => handlePointerEnd(event, false)}
                    >
                        {isImageLoading && (
                            <div className={styles.fullImageLoading} role='status' aria-label='Loading image'>
                                <ImageDown className={styles.loadingIcon} aria-hidden='true' />
                            </div>
                        )}
                        <div className={styles.fullImageSlides}>
                            {imageSlides.map((slide) => {
                                const isCurrent = slide.position === 'current';
                                const slideImageUrl = isCurrent
                                    ? currentImageUrl
                                    : resolveFallbackImageUrl(slide.image, false, failedImages);
                                const slideOffset = slide.position === 'previous'
                                    ? '-100%'
                                    : slide.position === 'next'
                                        ? '100%'
                                        : '0%';
                                const isSlideLoading = slideImageUrl !== null
                                    && !loadedImages.has(slideImageUrl)
                                    && !failedImages.has(slideImageUrl);
                                const slideIsAudio = slide.image.kind === 'audio';

                                return (
                                    <div
                                        key={`${slide.position}-${slide.image.id}-${slideImageUrl ?? 'unavailable'}`}
                                        className={styles.fullImageSlide}
                                        onTransitionEnd={(event) => {
                                            if (
                                                isCurrent
                                                && event.target === event.currentTarget
                                                && event.propertyName === 'transform'
                                                && swipeActionRef.current !== null
                                            ) {
                                                finishSwipeTransition();
                                            }
                                        }}
                                        style={{
                                            transform: `translateX(${slideOffset}) translateX(${swipeOffset}px)`,
                                            transition: isSwipeSettling
                                                ? `transform ${swipeTransitionDuration}ms cubic-bezier(0.22, 1, 0.36, 1)`
                                                : 'none'
                                        }}
                                    >
                                        {slideIsAudio ? (
                                            isCurrent
                                                ? <SpeciesAudioPlayer
                                                    key={slide.image.id}
                                                    image={slide.image}
                                                />
                                                : <SpeciesAudioPreview />
                                        ) : !slideImageUrl ? (
                                            <div className={styles.imageError}>Full-size image unavailable</div>
                                        ) : (
                                            <img
                                                ref={isCurrent ? imageRef : null}
                                                className={styles.fullImage}
                                                src={slideImageUrl}
                                                alt={isCurrent ? imageAlt : ''}
                                                draggable={false}
                                                loading='eager'
                                                decoding='async'
                                                onLoad={() => setLoadedImages((current) => new Set(current).add(slideImageUrl))}
                                                onError={() => setFailedImages((current) => new Set(current).add(slideImageUrl))}
                                                style={{
                                                    opacity: loadedImages.has(slideImageUrl) ? 1 : 0,
                                                    transform: isCurrent
                                                        ? `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
                                                        : 'none'
                                                }}
                                            />
                                        )}
                                        {!isCurrent && !slideIsAudio && isSlideLoading && (
                                            <div className={styles.fullImageLoading} aria-hidden='true'>
                                                <ImageDown className={styles.loadingIcon} aria-hidden='true' />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        {(hasImageCredits || image.location) && (
                            <div className={styles.imageMetadataOverlay} onPointerDown={(event) => event.stopPropagation()}>
                                {hasImageCredits && <ImageCredits image={image} />}
                                {image.location && <ImageLocation image={image} />}
                            </div>
                        )}
                        {image.labels.length > 0 && (
                            <div className={styles.imageLabels} role='group' aria-label='Image details'>
                                {image.labels.map((label) => <span className={styles.label} key={label}>{label}</span>)}
                            </div>
                        )}
                        <div
                            className={styles.viewerControls}
                            onPointerDown={(event) => event.stopPropagation()}
                        >
                            {externalUrl && (
                                <a
                                    className={styles.viewerExternalLink}
                                    href={externalUrl}
                                    target='_blank'
                                    rel='noreferrer'
                                    aria-label={externalLinkLabel}
                                    title={externalLinkTitle}
                                >
                                    <ExternalLink aria-hidden='true' />
                                </a>
                            )}
                            <SpeciesMapLayerButton
                                className={styles.viewerMapLayerButton}
                                species={species}
                                onShowSpeciesLayer={onShowSpeciesLayer}
                                activeSpeciesLayer={activeSpeciesLayer}
                                onClearSpeciesLayer={onClearSpeciesLayer}
                            />
                            {(!isAudio || hasImageNavigation) && (
                                <div
                                    className={styles.viewerNavigation}
                                    role='group'
                                    aria-label={isAudio ? 'Audio navigation' : 'Image navigation'}
                                >
                                    {!isAudio && (
                                        <button
                                            type='button'
                                            className={styles.imageSizeToggle}
                                            aria-label='Original resolution'
                                            aria-pressed={isOriginalImage}
                                            title='Original resolution'
                                            disabled={!canToggleImageSize}
                                            onClick={() => setIsOriginalImage((current) => !current)}
                                        >
                                            <Hd aria-hidden='true' />
                                        </button>
                                    )}
                                    {hasImageNavigation && (
                                        <>
                                            <button type='button' onClick={showPrevious} disabled={!loopNavigation && imageIndex === 0} aria-label='Previous image'>
                                                <ChevronLeft aria-hidden='true' />
                                            </button>
                                            <span>{loopNavigation ? `${imageIndex + 1} / ${images.length}` : imageIndex + 1}</span>
                                            <button
                                                type='button'
                                                onClick={() => void showNext()}
                                                disabled={
                                                    (!loopNavigation && imageIndex === images.length - 1 && !hasMoreImages)
                                                    || (loadingMoreImages && imageIndex === images.length - 1 && !loopNavigation)
                                                }
                                                aria-label='Next image'
                                            >
                                                <ChevronRight aria-hidden='true' />
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                        {!isAudio && (
                            <div
                                className={styles.floatingZoomControls}
                                role='group'
                                aria-label='Image zoom controls'
                                onPointerDown={(event) => event.stopPropagation()}
                            >
                                <button type='button' onClick={() => changeZoom(zoomRef.current + 0.5)} aria-label='Zoom in'>
                                    <ZoomIn aria-hidden='true' />
                                </button>
                                <button type='button' onClick={() => changeZoom(zoomRef.current - 0.5)} aria-label='Zoom out'>
                                    <ZoomOut aria-hidden='true' />
                                </button>
                                <button type='button' onClick={() => changeZoom(1)} aria-label='Reset zoom'>
                                    <RotateCcw aria-hidden='true' />
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </section>
        </div>,
        document.body
    );
}

function SpeciesAudioPlayer({ image }: Readonly<{ image: SpeciesImage }>) {
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioUrl = image.audioUrl ?? image.fullUrl;

    useEffect(() => () => {
        audioRef.current?.pause();
    }, []);

    const togglePlayback = () => {
        const audio = audioRef.current;
        if (!audio) {
            return;
        }
        if (audio.paused) {
            void audio.play().catch(() => setIsPlaying(false));
        } else {
            audio.pause();
        }
    };

    const restartPlayback = () => {
        const audio = audioRef.current;
        if (!audio) {
            return;
        }
        audio.currentTime = 0;
        setCurrentTime(0);
        void audio.play().catch(() => setIsPlaying(false));
    };

    return (
        <div className={styles.audioViewer}>
            <div
                className={styles.audioControls}
                role='group'
                aria-label='Audio controls'
                onPointerDown={(event) => event.stopPropagation()}
            >
                <button
                    type='button'
                    className={styles.audioControlButton}
                    aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                    title={isPlaying ? 'Pause' : 'Play'}
                    onClick={togglePlayback}
                >
                    {isPlaying ? <Pause aria-hidden='true' /> : <Play aria-hidden='true' />}
                </button>
                <button
                    type='button'
                    className={styles.audioControlButton}
                    aria-label='Restart audio'
                    title='Restart'
                    onClick={restartPlayback}
                >
                    <RotateCcw aria-hidden='true' />
                </button>
                <input
                    className={styles.audioProgress}
                    type='range'
                    min={0}
                    max={duration || 0}
                    step={0.1}
                    value={Math.min(currentTime, duration || 0)}
                    aria-label='Audio position'
                    onChange={(event) => {
                        const nextTime = Number(event.currentTarget.value);
                        if (audioRef.current) {
                            audioRef.current.currentTime = nextTime;
                        }
                        setCurrentTime(nextTime);
                    }}
                />
                <span className={styles.audioTime}>
                    {formatAudioTime(currentTime)} / {formatAudioTime(duration)}
                </span>
            </div>
            <audio
                ref={audioRef}
                className={styles.audioElement}
                src={audioUrl}
                preload='metadata'
                onLoadedMetadata={(event) => {
                    const nextDuration = event.currentTarget.duration;
                    setDuration(Number.isFinite(nextDuration) ? nextDuration : 0);
                }}
                onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
            />
        </div>
    );
}

function SpeciesAudioPreview() {
    return (
        <div className={styles.audioPreview} aria-label='Adjacent audio recording'>
            <span className={styles.audioPlaceholder}>
                <Volume2 aria-hidden='true' />
            </span>
        </div>
    );
}

function formatAudioTime(value: number): string {
    if (!Number.isFinite(value) || value < 0) {
        return '0:00';
    }
    const minutes = Math.floor(value / 60);
    const seconds = Math.floor(value % 60);
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function ImageCredits({ image }: Readonly<{ image: SpeciesImage }>) {
    const credits = image.credits;
    if (image.source === 'gbif') {
        if (!credits?.rightsHolder && !credits?.license) {
            return null;
        }

        return (
            <span className={styles.creditList}>
                {credits.rightsHolder && (
                    <span className={styles.creditItem}>
                        <Copyright aria-label='Copyright' />
                        <span>© {credits.rightsHolder}</span>
                    </span>
                )}
                {credits.license && <span className={styles.creditItem}>({getLicenseName(credits.license)})</span>}
            </span>
        );
    }
    if (!image.attribution) {
        return null;
    }

    return (
        <span className={styles.creditItem}>
            <Copyright aria-label='Attribution' />
            <span>{image.attribution}</span>
        </span>
    );
}

function ImageLocation({ image }: Readonly<{ image: SpeciesImage }>) {
    const location = image.location;
    if (!location) {
        return null;
    }

    const place = [location.region || location.stateProvince, location.country].filter(Boolean).join(', ');
    if (!place) {
        return null;
    }

    return (
        <span className={styles.creditItem}>
            <MapPin aria-label='Photo location' />
            <span>{place}</span>
        </span>
    );
}

function getLicenseName(license: string): string {
    try {
        const url = new URL(license);
        if (url.hostname.endsWith('creativecommons.org')) {
            const parts = url.pathname.split('/').filter(Boolean).slice(-2);
            const code = parts[0];
            const version = parts[1];
            if (code) {
                return version ? `CC ${code.toUpperCase()} ${version}` : `CC ${code.toUpperCase()}`;
            }
        }
    } catch {
        return license;
    }
    return license;
}

function getDistance(first: Point, second: Point): number {
    return Math.hypot(first.x - second.x, first.y - second.y);
}

// Return the first rendition that has not failed yet, preferring the
// requested size, then the largest known alternate, then the thumbnail.
// Returns null only when every known rendition has failed.
function resolveFallbackImageUrl(
    image: SpeciesImage,
    preferOriginal: boolean,
    failedImages: ReadonlySet<string>
): string | null {
    const candidates: string[] = [];
    const preferred = preferOriginal ? image.fullUrl : (image.largeUrl ?? image.fullUrl);
    for (const url of [preferred, image.largeUrl, image.fullUrl, image.thumbnailUrl]) {
        if (url && !candidates.includes(url)) {
            candidates.push(url);
        }
    }
    return candidates.find((url) => !failedImages.has(url)) ?? null;
}
