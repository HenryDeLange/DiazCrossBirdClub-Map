const nonLivingSpecimenBases = [
    'PRESERVED_SPECIMEN',
    'FOSSIL_SPECIMEN',
    'OBSERVATION',
    'HUMAN_OBSERVATION',
    'MACHINE_OBSERVATION',
    'MATERIAL_SAMPLE',
    'LITERATURE',
    'MATERIAL_CITATION',
    'OCCURRENCE',
    'UNKNOWN'
] as const;

export type GbifOccurrenceStatus = {
    basisOfRecord?: string;
    qualityGrade?: string;
    quality_grade?: string;
    'http://unknown.org/captive_cultivated'?: string | boolean;
}

export function addGbifOccurrenceFilters(params: URLSearchParams): void {
    for (const basis of nonLivingSpecimenBases) {
        params.append('basisOfRecord', basis);
    }
}

export function isEligibleGbifOccurrence(occurrence: GbifOccurrenceStatus): boolean {
    if (occurrence.basisOfRecord?.trim().toUpperCase() === 'LIVING_SPECIMEN'
        || (occurrence.qualityGrade ?? occurrence.quality_grade)?.trim().toLowerCase() === 'casual') {
        return false;
    }
    const captive = occurrence['http://unknown.org/captive_cultivated'];
    if (typeof captive === 'boolean') {
        return !captive;
    }
    const value = captive?.trim().toLowerCase().replace(/[_\s-]+/g, ' ');
    return !value || !['captive', 'cultivated', 'captive cultivated', 'true', 'yes', '1'].includes(value);
}

export function getGbifDatasetLabel(datasetName: string | undefined): string {
    const name = datasetName?.trim();
    if (!name) {
        return 'Source not provided';
    }
    if (/^iNaturalist research[- ]grade observations$/i.test(name)) {
        return 'iNaturalist';
    }
    if (/^Observation\.org,?\s*Nature data from around the World$/i.test(name)
        || /^Observation\.org$/i.test(name)) {
        return 'Observation.org';
    }
    if (/^Southern African Bird Atlas Project 2$/i.test(name)) {
        return 'SABAP2';
    }
    if (/^Southern African Bird Atlas Project$/i.test(name)) {
        return 'SABAP';
    }
    if (/^Natural History Museum \(London\) Collection Specimens$/i.test(name)) {
        return 'NHM - London';
    }
    if (/^SAFRING:\s*Historical Bird Ringing Records \(2005-2009\)$/i.test(name)) {
        return 'SAFRING';
    }
    if (/^Xeno-canto\s*[-\u2013\u2014]\s*Bird sounds from around the world$/i.test(name)) {
        return 'Xeno-canto';
    }
    if (/^Birda\s*[-\u2013\u2014]\s*Global Observation Dataset$/i.test(name)) {
        return 'Birda';
    }
    return name;
}
