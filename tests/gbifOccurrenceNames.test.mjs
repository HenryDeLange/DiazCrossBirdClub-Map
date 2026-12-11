import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getOccurrenceNames, getOccurrenceTaxonKey, needsOccurrenceTaxonNames } from '../src/map/controls/species/gbifOccurrenceNames.ts';

const selectedSpecies = {
    gbifTaxonKey: 2493963,
    scientificName: 'Dicrurus adsimilis',
    displayName: 'Fork-tailed Drongo'
};

test('resolves a missing common name and uses the canonical scientific name', () => {
    const occurrence = {
        taxonKey: 7340730,
        speciesKey: 7340730,
        taxonRank: 'SPECIES',
        species: 'Cinnyris afer',
        scientificName: 'Cinnyris afer (Linnaeus, 1766)'
    };
    assert.equal(needsOccurrenceTaxonNames(occurrence), true);
    assert.deepEqual(getOccurrenceNames(occurrence, {
        canonicalName: 'Cinnyris afer',
        scientificName: 'Cinnyris afer (Linnaeus, 1766)',
        vernacularName: 'Greater Double-collared Sunbird',
        rank: 'SPECIES'
    }, selectedSpecies), {
        commonName: 'Greater Double-collared Sunbird',
        scientificName: 'Cinnyris afer',
        displayName: 'Greater Double-collared Sunbird'
    });
});

test('uses the recorded subspecies rather than the selected parent species', () => {
    const occurrence = {
        taxonKey: 7340901,
        speciesKey: 2493963,
        taxonRank: 'SUBSPECIES',
        species: 'Dicrurus adsimilis',
        scientificName: 'Dicrurus adsimilis adsimilis (Bechstein, 1794)'
    };
    assert.equal(getOccurrenceTaxonKey(occurrence), 7340901);
    assert.equal(needsOccurrenceTaxonNames(occurrence), true);
    assert.deepEqual(getOccurrenceNames(occurrence, {
        rank: 'SUBSPECIES',
        canonicalName: 'Dicrurus adsimilis adsimilis',
        vernacularName: 'Coastal Fork-tailed Drongo'
    }, selectedSpecies), {
        commonName: 'Coastal Fork-tailed Drongo',
        scientificName: 'Dicrurus adsimilis adsimilis',
        displayName: 'Coastal Fork-tailed Drongo'
    });
});

test('uses rank-aware, unauthored names if a taxon lookup fails', () => {
    const subspecies = {
        taxonKey: 6088923,
        speciesKey: 2493963,
        taxonRank: 'SUBSPECIES',
        species: 'Dicrurus adsimilis',
        scientificName: 'Dicrurus adsimilis fugax W.Peters, 1868'
    };
    assert.deepEqual(getOccurrenceNames(subspecies, null, selectedSpecies), {
        commonName: undefined,
        scientificName: 'Dicrurus adsimilis fugax',
        displayName: 'Dicrurus adsimilis fugax'
    });
    assert.equal(getOccurrenceNames({
        ...subspecies,
        scientificName: 'Dicrurus adsimilis subsp. fugax W.Peters, 1868'
    }, null, selectedSpecies).scientificName, 'Dicrurus adsimilis subsp. fugax');
    assert.equal(getOccurrenceNames({
        taxonKey: 1,
        taxonRank: 'SPECIES',
        scientificName: 'Cinnyris afer von Linnaeus, 1766'
    }, null, selectedSpecies).scientificName, 'Cinnyris afer');
});

test('does not use a parent taxon key or name for a lower-rank record', () => {
    const occurrence = {
        speciesKey: 2493963,
        taxonRank: 'SUBSPECIES',
        scientificName: 'Dicrurus adsimilis fugax W.Peters, 1868'
    };
    assert.equal(getOccurrenceTaxonKey(occurrence), undefined);
    assert.equal(needsOccurrenceTaxonNames(occurrence), false);
    assert.equal(getOccurrenceNames(occurrence, null, selectedSpecies).displayName, 'Dicrurus adsimilis fugax');
    assert.equal(getOccurrenceTaxonKey({ speciesKey: 2493963, taxonRank: 'SPECIES' }), 2493963);
});

test('uses available occurrence names without a lookup and respects a preferred detail name', () => {
    const occurrence = {
        taxonKey: 2493963,
        speciesKey: 2493963,
        species: 'Dicrurus adsimilis',
        scientificName: 'Dicrurus adsimilis (Bechstein, 1794)',
        vernacularName: 'Fork-tailed Drongo'
    };
    assert.equal(needsOccurrenceTaxonNames(occurrence), false);
    assert.equal(getOccurrenceNames(occurrence, undefined, selectedSpecies, {
        scientificName: 'Dicrurus adsimilis',
        commonName: 'Preferred name'
    }).displayName, 'Preferred name');
});

test('does not replace a subspecies name with an enriched parent taxon name', () => {
    const occurrence = {
        taxonKey: 7340901,
        speciesKey: 2493963,
        taxonRank: 'SUBSPECIES',
        scientificName: 'Dicrurus adsimilis adsimilis (Bechstein, 1794)'
    };
    const taxon = { canonicalName: 'Dicrurus adsimilis adsimilis', vernacularName: 'Coastal Fork-tailed Drongo' };
    const inat = { scientificName: 'Dicrurus adsimilis', commonName: 'Fork-tailed Drongo' };
    assert.equal(getOccurrenceNames(occurrence, taxon, selectedSpecies, inat).displayName, 'Coastal Fork-tailed Drongo');
    assert.equal(getOccurrenceNames(occurrence, null, selectedSpecies, inat).displayName, 'Dicrurus adsimilis adsimilis');
});

test('does not treat a selected taxon placeholder as a common name', () => {
    assert.equal(getOccurrenceNames({
        taxonKey: 2493963,
        speciesKey: 2493963,
        taxonRank: 'SPECIES',
        species: 'Dicrurus adsimilis'
    }, null, { ...selectedSpecies, displayName: 'GBIF taxon 2493963' }).displayName, 'Dicrurus adsimilis');
});

test('does not display an authored name when its rank cannot be determined', () => {
    assert.deepEqual(getOccurrenceNames({
        scientificName: 'Dicrurus adsimilis fugax W.Peters, 1868'
    }, null, selectedSpecies), {
        commonName: undefined,
        scientificName: undefined,
        displayName: 'Name not provided'
    });
});
