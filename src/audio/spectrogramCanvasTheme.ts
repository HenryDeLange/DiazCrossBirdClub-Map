// Spectrogram colormaps, one per app theme, so the graphic keeps the same
// "quiet is dark, loud is bright" reading while matching the page around it.
const colormapStops: Record<SpectrogramThemeName, Array<[number, number, number]>> = {
    // Inferno-like ramp for dark pages.
    dark: [
        [8, 6, 20],
        [87, 16, 110],
        [188, 55, 84],
        [249, 142, 9],
        [252, 255, 164]
    ],
    // Deep blue to warm highlight ramp for light pages: the low end sits on the
    // panel background instead of near-black, so the graphic does not read as
    // a dark hole in a light layout.
    light: [
        [235, 240, 248],
        [150, 168, 214],
        [92, 106, 176],
        [58, 62, 120],
        [26, 24, 58]
    ]
};

export type SpectrogramThemeName = 'light' | 'dark';

function spectrogramColor(theme: SpectrogramThemeName, value: number): [number, number, number] {
    const stops = colormapStops[theme];
    const clamped = Math.min(1, Math.max(0, value));
    const scaled = clamped * (stops.length - 1);
    const stopIndex = Math.min(stops.length - 2, Math.floor(scaled));
    const blend = scaled - stopIndex;
    const from = stops[stopIndex];
    const to = stops[stopIndex + 1];

    return [
        Math.round(from[0] + (to[0] - from[0]) * blend),
        Math.round(from[1] + (to[1] - from[1]) * blend),
        Math.round(from[2] + (to[2] - from[2]) * blend)
    ];
}

export { spectrogramColor };