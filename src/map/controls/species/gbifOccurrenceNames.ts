export type GbifOccurrenceNameFields = {
    taxonKey?: number;
    speciesKey?: number;
    taxonRank?: string;
    canonicalName?: string;
    species?: string;
    scientificName?: string;
    vernacularName?: string;
}

export type GbifTaxonNames = {
    canonicalName?: string;
    scientificName?: string;
    vernacularName?: string;
    rank?: string;
}

type SelectedTaxon = {
    gbifTaxonKey?: number;
    scientificName: string;
    displayName: string;
}

export function getOccurrenceTaxonKey(occurrence: GbifOccurrenceNameFields): number | undefined {
    if (isTaxonKey(occurrence.taxonKey)) {
        return occurrence.taxonKey;
    }
    if (occurrence.taxonRank?.toUpperCase() === 'SPECIES' && isTaxonKey(occurrence.speciesKey)) {
        return occurrence.speciesKey;
    }
    return undefined;
}

export function needsOccurrenceTaxonNames(occurrence: GbifOccurrenceNameFields): boolean {
    return getOccurrenceTaxonKey(occurrence) !== undefined
        && (!occurrence.vernacularName?.trim() || !getProvidedCanonicalName(occurrence));
}

export function getOccurrenceNames(
    occurrence: GbifOccurrenceNameFields,
    taxon: GbifTaxonNames | null | undefined,
    selectedTaxon: SelectedTaxon,
    preferredTaxon?: { scientificName?: string; commonName?: string }
): { commonName?: string; scientificName?: string; displayName: string } {
    const key = getOccurrenceTaxonKey(occurrence);
    const isSelectedTaxon = key !== undefined && key === selectedTaxon.gbifTaxonKey;
    const rank = taxon?.rank || occurrence.taxonRank;
    const scientificName = taxon?.canonicalName?.trim()
        || getProvidedCanonicalName(occurrence)
        || canonicalFromScientificName(taxon?.scientificName, rank)
        || canonicalFromScientificName(occurrence.scientificName, occurrence.taxonRank || rank)
        || (isSelectedTaxon ? canonicalFromScientificName(selectedTaxon.scientificName, rank) : undefined);
    const selectedDisplayName = selectedTaxon.displayName.trim();
    const selectedCommonName = isSelectedTaxon && selectedDisplayName !== selectedTaxon.scientificName.trim()
        && !/^GBIF (?:taxon|species) \d+$/i.test(selectedDisplayName)
        ? selectedDisplayName
        : undefined;
    const preferredCommonName = scientificName && preferredTaxon?.scientificName
        && normalizeName(scientificName) === normalizeName(preferredTaxon.scientificName)
        ? preferredTaxon.commonName?.trim()
        : undefined;
    const commonName = preferredCommonName
        || taxon?.vernacularName?.trim()
        || occurrence.vernacularName?.trim()
        || selectedCommonName
        || undefined;
    return {
        commonName,
        scientificName,
        displayName: commonName || scientificName || (key !== undefined ? `GBIF taxon ${key}` : 'Name not provided')
    };
}

function getProvidedCanonicalName(occurrence: GbifOccurrenceNameFields): string | undefined {
    const canonicalName = occurrence.canonicalName?.trim();
    if (canonicalName) {
        return canonicalName;
    }
    const sameSpecies = isTaxonKey(occurrence.taxonKey)
        && occurrence.taxonKey === occurrence.speciesKey;
    const speciesRank = occurrence.taxonRank?.toUpperCase() === 'SPECIES'
        && (!isTaxonKey(occurrence.taxonKey) || !isTaxonKey(occurrence.speciesKey) || sameSpecies);
    return sameSpecies || speciesRank ? occurrence.species?.trim() || undefined : undefined;
}

function canonicalFromScientificName(value: string | undefined, rank: string | undefined): string | undefined {
    const name = value?.trim();
    if (!name) {
        return undefined;
    }
    const genus = '\\p{Lu}[\\p{L}\\p{M}-]*(?:\\s+\\(\\p{Lu}[\\p{L}\\p{M}-]*\\))?';
    const epithet = '(?:×\\s*)?\\p{Ll}[\\p{L}\\p{M}-]*';
    const infra = `(?:(?:subsp|ssp|var|f)\\.\\s+)?${epithet}`;
    const normalizedRank = rank?.toUpperCase();
    let pattern: string;
    if (normalizedRank === 'SPECIES') {
        pattern = `${genus}\\s+${epithet}`;
    } else if (normalizedRank && ['SUBSPECIES', 'VARIETY', 'SUBVARIETY', 'FORM', 'SUBFORM', 'INFRASPECIFIC_NAME'].includes(normalizedRank)) {
        pattern = `${genus}\\s+${epithet}\\s+${infra}(?:\\s+(?:subsp|ssp|var|f)\\.\\s+${epithet})*`;
    } else if (normalizedRank && ['GENUS', 'SUBGENUS', 'FAMILY', 'ORDER', 'CLASS', 'PHYLUM', 'KINGDOM'].includes(normalizedRank)) {
        pattern = genus;
    } else {
        pattern = `${genus}(?:\\s+${epithet}(?:\\s+${infra})?)?`;
        return new RegExp(`^${pattern}$`, 'u').test(name) ? name : undefined;
    }
    return new RegExp(`^(${pattern})(?=\\s|$)`, 'u').exec(name)?.[1];
}

function isTaxonKey(key: number | undefined): key is number {
    return typeof key === 'number' && Number.isSafeInteger(key) && key > 0;
}

function normalizeName(name: string): string {
    return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
