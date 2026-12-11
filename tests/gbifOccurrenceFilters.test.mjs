import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addGbifOccurrenceFilters, getGbifDatasetLabel, isEligibleGbifOccurrence } from '../src/map/controls/species/gbifOccurrenceFilters.ts';

test('excludes explicitly captive, cultivated, casual and living specimen records', () => {
    for (const value of [true, 'true', 'Captive', 'cultivated', 'captive_cultivated']) {
        assert.equal(isEligibleGbifOccurrence({ 'http://unknown.org/captive_cultivated': value }), false);
    }
    assert.equal(isEligibleGbifOccurrence({ quality_grade: 'casual' }), false);
    assert.equal(isEligibleGbifOccurrence({ qualityGrade: 'CASUAL' }), false);
    assert.equal(isEligibleGbifOccurrence({ basisOfRecord: 'LIVING_SPECIMEN' }), false);
});

test('keeps wild, verifiable and unspecified records', () => {
    for (const value of [false, 'false', 'wild', undefined]) {
        assert.equal(isEligibleGbifOccurrence({ 'http://unknown.org/captive_cultivated': value }), true);
    }
    assert.equal(isEligibleGbifOccurrence({ quality_grade: 'needs_id', basisOfRecord: 'HUMAN_OBSERVATION' }), true);
    assert.equal(isEligibleGbifOccurrence({}), true);
});

test('GBIF filters retain observation types but exclude living specimens', () => {
    const params = new URLSearchParams();
    addGbifOccurrenceFilters(params);
    assert.ok(params.getAll('basisOfRecord').includes('HUMAN_OBSERVATION'));
    assert.ok(!params.getAll('basisOfRecord').includes('LIVING_SPECIMEN'));
});

test('abbreviates known dataset names and retains other sources', () => {
    assert.equal(getGbifDatasetLabel('iNaturalist Research-grade Observations'), 'iNaturalist');
    assert.equal(getGbifDatasetLabel('southern african bird atlas project 2'), 'SABAP2');
    assert.equal(getGbifDatasetLabel('Birda - Global Observation Dataset'), 'Birda');
    assert.equal(getGbifDatasetLabel('birda \u2013 global observation dataset'), 'Birda');
    assert.equal(getGbifDatasetLabel('Birda - Other Dataset'), 'Birda - Other Dataset');
    assert.equal(getGbifDatasetLabel('Other dataset'), 'Other dataset');
    assert.equal(getGbifDatasetLabel(undefined), 'Source not provided');
});
