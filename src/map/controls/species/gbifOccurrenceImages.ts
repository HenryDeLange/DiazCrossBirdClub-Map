import { getINatPhotoUrl } from './iNatPhotoUrl';
import { isEligibleGbifOccurrence, type GbifOccurrenceStatus } from './gbifOccurrenceFilters';
import type { SpeciesImage } from './types';

type GbifOccurrenceMedia = {
    type?: string;
    format?: string;
    identifier?: string;
    creator?: string;
    license?: string;
    rightsHolder?: string;
    source?: string;
    title?: string;
    description?: string;
    rank?: string;
    primary?: boolean;
    isPrimary?: boolean;
    width?: number;
    height?: number;
}

type GbifAnnotation = {
    label?: string;
    value?: string;
    controlled_attribute?: { label?: string };
    controlled_value?: { label?: string };
}

export type GbifOccurrence = GbifOccurrenceStatus & {
    key?: number;
    lifeStage?: string | null;
    sex?: string | null;
    country?: string | null;
    stateProvince?: string | null;
    county?: string | null;
    municipality?: string | null;
    locality?: string | null;
    verbatimLocality?: string | null;
    annotations?: GbifAnnotation[];
    media?: GbifOccurrenceMedia[] | GbifOccurrenceMedia;
}

export function parseOccurrenceImages(occurrences: GbifOccurrence[]): SpeciesImage[] {
    const seenIdentifiers = new Set<string>();
    const images: Array<{ image: SpeciesImage; primary: boolean; pixelCount: number; index: number }> = [];
    let imageIndex = 0;
    for (const occurrence of occurrences) {
        if (!isEligibleGbifOccurrence(occurrence)) {
            continue;
        }
        for (const [mediaIndex, media] of normalizeOccurrenceMedia(occurrence.media).entries()) {
            if (media.type && media.type !== 'StillImage') {
                continue;
            }
            if (isXenoCantoMedia(media)) {
                continue;
            }
            const imageUrl = getHttpsImageUrl(media.identifier);
            if (!imageUrl || seenIdentifiers.has(imageUrl)) {
                continue;
            }
            seenIdentifiers.add(imageUrl);
            const pixelCount = typeof media.width === 'number' && typeof media.height === 'number'
                ? media.width * media.height
                : 0;
            const fullUrl = getINatPhotoUrl(imageUrl, 'original') ?? imageUrl;
            const largeUrl = getINatPhotoUrl(imageUrl, 'large') ?? fullUrl;
            images.push({
                image: {
                    id: `${occurrence.key ?? 'occurrence'}-${mediaIndex}-${imageUrl}`,
                    source: 'gbif',
                    thumbnailUrl: getINatPhotoUrl(imageUrl, 'medium') ?? imageUrl,
                    ...(largeUrl !== fullUrl ? { largeUrl } : {}),
                    fullUrl,
                    attribution: getMediaAttribution(media),
                    credits: {
                        creator: media.creator,
                        rightsHolder: media.rightsHolder,
                        license: media.license,
                        source: media.source
                    },
                    location: getOccurrenceLocation(occurrence),
                    labels: getMediaLabels(occurrence, media)
                },
                primary: media.primary === true || media.isPrimary === true,
                pixelCount,
                index: imageIndex++
            });
        }
    }

    return images
        .sort((first, second) => Number(second.primary) - Number(first.primary)
            || second.pixelCount - first.pixelCount
            || first.index - second.index)
        .map(({ image }) => image);
}

export function parseOccurrenceAudios(occurrences: GbifOccurrence[]): SpeciesImage[] {
    const seenIdentifiers = new Set<string>();
    const audios: SpeciesImage[] = [];
    for (const occurrence of occurrences) {
        if (!isEligibleGbifOccurrence(occurrence)) {
            continue;
        }
        const occurrenceMedia = normalizeOccurrenceMedia(occurrence.media);
        for (const [mediaIndex, media] of occurrenceMedia.entries()) {
            if (!isAudioMedia(media)) {
                continue;
            }
            const audioUrl = getHttpsMediaUrl(media.identifier);
            if (!audioUrl || seenIdentifiers.has(audioUrl)) {
                continue;
            }
            seenIdentifiers.add(audioUrl);
            const labels = getMediaLabels(occurrence, media);
            audios.push({
                id: `${occurrence.key ?? 'occurrence'}-audio-${mediaIndex}-${audioUrl}`,
                source: 'gbif',
                kind: 'audio',
                thumbnailUrl: '',
                fullUrl: audioUrl,
                audioUrl,
                attribution: getMediaAttribution(media),
                credits: {
                    creator: media.creator,
                    rightsHolder: media.rightsHolder,
                    license: media.license,
                    source: media.source
                },
                location: getOccurrenceLocation(occurrence),
                labels
            });
        }
    }
    return audios;
}

export function parseOccurrenceMedia(occurrences: GbifOccurrence[]): SpeciesImage[] {
    return [
        ...parseOccurrenceImages(occurrences),
        ...parseOccurrenceAudios(occurrences)
    ];
}

function normalizeOccurrenceMedia(media: GbifOccurrence['media']): GbifOccurrenceMedia[] {
    if (Array.isArray(media)) {
        return media;
    }
    return media ? [media] : [];
}

function isAudioMedia(media: GbifOccurrenceMedia): boolean {
    const type = media.type?.trim();
    const format = media.format?.trim().toLowerCase();
    if (type?.toLowerCase() === 'sound') {
        return true;
    }
    if (format?.startsWith('audio/') || format?.includes('mpeg')) {
        return true;
    }
    return Boolean(media.identifier
        && /\.(?:wav|mp3|m4a|aac|ogg|oga|flac)(?:[?#].*)?$/i.test(media.identifier));
}

function isXenoCantoMedia(media: GbifOccurrenceMedia): boolean {
    return [media.identifier, media.source, media.title, media.description, media.creator, media.rightsHolder]
        .some((value) => value !== undefined && /xeno[-\s]?canto/i.test(value));
}

function getOccurrenceLocation(occurrence: GbifOccurrence): SpeciesImage['location'] {
    const region = [occurrence.locality, occurrence.municipality, occurrence.county, occurrence.verbatimLocality, occurrence.stateProvince]
        .find((value) => value && value !== occurrence.country);
    const location = {
        country: occurrence.country || undefined,
        stateProvince: occurrence.stateProvince || undefined,
        region: region || undefined
    };
    return Object.values(location).some((value) => value !== undefined) ? location : undefined;
}

function getHttpsImageUrl(value: string | undefined): string | undefined {
    if (!value) {
        return undefined;
    }
    try {
        const url = new URL(value);
        if (url.protocol === 'http:') {
            url.protocol = 'https:';
        }
        return url.protocol === 'https:' ? url.toString() : undefined;
    } catch {
        return undefined;
    }
}

function getHttpsMediaUrl(value: string | undefined): string | undefined {
    return getHttpsImageUrl(value);
}

function getMediaAttribution(media: GbifOccurrenceMedia): string | undefined {
    const licenseNeedsAttribution = Boolean(media.license && /\bby(?:[-/ ]|$)/i.test(media.license));
    if (!media.rightsHolder && !licenseNeedsAttribution) {
        return undefined;
    }
    return [
        media.rightsHolder && `© ${media.rightsHolder}`,
        media.license && `License: ${media.license}`,
    ].filter((line): line is string => Boolean(line)).join('\n');
}

function getMediaLabels(occurrence: GbifOccurrence, media: GbifOccurrenceMedia): string[] {
    const labels = new Set<string>();
    if (media.primary === true || media.isPrimary === true) {
        labels.add('Primary');
    } else if (media.primary === false || media.isPrimary === false) {
        labels.add('Secondary');
    }
    if (media.rank) {
        labels.add(formatLabel(media.rank));
    }
    if (occurrence.lifeStage) {
        labels.add(formatLabel(occurrence.lifeStage));
    }
    if (occurrence.sex) {
        labels.add(formatLabel(occurrence.sex));
    }
    for (const annotation of occurrence.annotations ?? []) {
        const annotationText = annotation.controlled_value?.label
            ?? annotation.value
            ?? annotation.label
            ?? annotation.controlled_attribute?.label;
        if (annotationText) {
            labels.add(formatLabel(annotationText));
        }
    }
    const metadataText = `${media.title ?? ''} ${media.description ?? ''}`;
    for (const label of ['primary', 'secondary', 'adult', 'juvenile', 'nestling', 'fledgling', 'chick', 'egg', 'nest', 'male', 'female']) {
        if (new RegExp(`\\b${label}\\b`, 'i').test(metadataText)) {
            labels.add(formatLabel(label));
        }
    }
    return [...labels];
}

function formatLabel(value: string): string {
    return value
        .replace(/[_-]+/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
