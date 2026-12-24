import type { Spectrogram } from './audioProcessing';
import type { SpectrogramScale } from './spectrogramScale';
import { spectrogramColor, type SpectrogramThemeName } from './spectrogramCanvasTheme';

// Colormapped source bitmaps are cached per (spectrogram, theme) pair, so the
// per-pixel math runs once per result and per theme instead of on every redraw.
const bitmapCache = new WeakMap<Spectrogram, Map<SpectrogramThemeName, HTMLCanvasElement>>();

export function renderSpectrogramBitmap(spectrogram: Spectrogram, theme: SpectrogramThemeName): HTMLCanvasElement | null {
    let byTheme = bitmapCache.get(spectrogram);

    if (!byTheme) {
        byTheme = new Map();
        bitmapCache.set(spectrogram, byTheme);
    }

    const cached = byTheme.get(theme);

    if (cached) {
        return cached;
    }

    const { columns, rows, max, data } = spectrogram;
    const source = document.createElement('canvas');
    source.width = columns;
    source.height = rows;
    const context = source.getContext('2d');

    if (!context) {
        return null;
    }

    const image = context.createImageData(columns, rows);
    const logMax = Math.log1p(max);

    for (let index = 0; index < data.length; index += 1) {
        const value = logMax > 0 ? Math.log1p(data[index]) / logMax : 0;
        const [red, green, blue] = spectrogramColor(theme, Math.pow(value, 0.8));
        const pixel = index * 4;
        image.data[pixel] = red;
        image.data[pixel + 1] = green;
        image.data[pixel + 2] = blue;
        image.data[pixel + 3] = 255;
    }

    context.putImageData(image, 0, 0);
    byTheme.set(theme, source);
    return source;
}

// Denoised clip overlay mapped onto the trim region of the full spectrogram.
export type SpectrogramClip = {
    startSeconds: number;
    endSeconds: number;
    spectrogram: Spectrogram;
};

export type SpectrogramDraw = {
    duration: number;
    spectrogram: Spectrogram;
    theme: SpectrogramThemeName;
    // The frequency scale (bird-call warp + optional band-crop). The base
    // image and the clip overlay are both resampled through it, so the
    // denoised highlight always lines up with the graphic underneath, and
    // blocked ranges are cropped out of the display.
    scale: SpectrogramScale;
    clip?: SpectrogramClip | null;
};

export function drawSpectrogram(canvas: HTMLCanvasElement, draw: SpectrogramDraw): void {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    if (width === 0 || height === 0) {
        return;
    }

    const devicePixelRatio = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * devicePixelRatio);
    const pixelHeight = Math.round(height * devicePixelRatio);

    // Resizing the canvas resets its bitmap, so only do it when the size
    // actually changed.
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
    }

    const context = canvas.getContext('2d');

    if (!context) {
        return;
    }

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    // Draws one source bitmap into a destination x-range through the scale.
    // The source bitmap always covers the full analysed range on the unwarped
    // log row axis; each kept scale segment maps its display slice onto the
    // matching source rows, stretched by the warp within the segment.
    // Blocked ranges simply have no segment, so the cleared canvas background
    // (and trim mask) shows through: the vertical crop the band blocking applies.
    const drawScaled = (source: HTMLCanvasElement, fromX: number, toX: number) => {
        const destinationWidth = Math.max(1, toX - fromX);

        for (const segment of draw.scale.segments) {
            const displayTop = segment.displayTop;
            const displayBottom = segment.displayBottom;

            if (!(displayBottom > displayTop)) {
                continue;
            }

            // Subdivide each segment finely enough that the warp stays smooth
            // without oversampling thin segments.
            const strips = Math.max(1, Math.min(48, Math.ceil(((displayBottom - displayTop) * canvas.height) / 4)));

            for (let strip = 0; strip < strips; strip += 1) {
                const vTop = displayTop + ((displayBottom - displayTop) * strip) / strips;
                const vBottom = displayTop + ((displayBottom - displayTop) * (strip + 1)) / strips;
                // Unwarped position inside the segment, then its log-row range.
                const uTop = draw.scale.unwarp(vTop);
                const uBottom = draw.scale.unwarp(vBottom);
                const positionTop = segment.uWidth > 0 ? (uTop - segment.uStart) / segment.uWidth : 0;
                const positionBottom = segment.uWidth > 0 ? (uBottom - segment.uStart) / segment.uWidth : 1;
                const logTop = segment.xHigh + Math.max(0, Math.min(1, positionTop)) * segment.logWidth;
                const logBottom = segment.xHigh + Math.max(0, Math.min(1, positionBottom)) * segment.logWidth;
                const sourceY = logTop * source.height;
                const sourceHeight = Math.max(0.5, (logBottom - logTop) * source.height);
                const destinationY = vTop * canvas.height;
                const destinationHeight = Math.max(0.5, (vBottom - vTop) * canvas.height);

                context.drawImage(
                    source,
                    0, sourceY, source.width, sourceHeight,
                    fromX, destinationY, destinationWidth, destinationHeight
                );
            }
        }
    };

    const baseBitmap = renderSpectrogramBitmap(draw.spectrogram, draw.theme);

    if (!baseBitmap) {
        return;
    }

    context.clearRect(0, 0, canvas.width, canvas.height);
    drawScaled(baseBitmap, 0, canvas.width);

    // The clip spectrogram (denoised + volume applied) only covers the
    // selected range, so map it onto that region of the full-width graphic
    // instead of stretching it across the recording.
    if (draw.clip) {
        const clipBitmap = renderSpectrogramBitmap(draw.clip.spectrogram, draw.theme);

        if (clipBitmap) {
            drawScaled(clipBitmap, (draw.clip.startSeconds / draw.duration) * canvas.width, (draw.clip.endSeconds / draw.duration) * canvas.width);
        }
    }
}