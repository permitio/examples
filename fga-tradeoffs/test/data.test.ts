import { describe, expect, it } from 'vitest';

import { type Dataset, loadDataset, parseDataset, ruleAllows } from '#src/data';

const data: Dataset = {
  Visit: [],
  Diagnosis: [
    { id: 'open', concealment: false },
    { id: 'hidden', concealment: true },
  ],
  Practitioner: [
    { practitioner_id: 'shown', is_advertised: true },
    { practitioner_id: 'unlisted', is_advertised: false },
  ],
};

const visit = (overrides: Partial<Dataset['Visit'][number]> = {}) => ({
  appointment_id: '1',
  practitioner_id: 'shown',
  diagnosis: ['open'],
  concealed: false,
  ...overrides,
});

describe('ruleAllows', () => {
  it('allows an open visit with open diagnoses and an advertised practitioner', () => {
    expect(ruleAllows(visit(), data)).toBe(true);
  });

  it('denies a concealed visit', () => {
    expect(ruleAllows(visit({ concealed: true }), data)).toBe(false);
  });

  it('denies a visit with any concealed diagnosis', () => {
    expect(ruleAllows(visit({ diagnosis: ['open', 'hidden'] }), data)).toBe(false);
  });

  it('denies a visit whose practitioner is not advertised', () => {
    expect(ruleAllows(visit({ practitioner_id: 'unlisted' }), data)).toBe(false);
  });

  it('denies a visit that refers to a diagnosis or practitioner the data lacks', () => {
    expect(ruleAllows(visit({ diagnosis: ['missing'] }), data)).toBe(false);
    expect(ruleAllows(visit({ practitioner_id: 'missing' }), data)).toBe(false);
  });

  it('allows a visit with no diagnoses when the rest passes', () => {
    expect(ruleAllows(visit({ diagnosis: [] }), data)).toBe(true);
  });
});

describe('loadDataset', () => {
  it('loads data/data.json, whose visits the rule answers as the README says', () => {
    const dataset = loadDataset();
    expect(dataset.Visit.map((v) => ruleAllows(v, dataset))).toEqual([
      true,
      false,
      false,
      false,
      true,
      true,
    ]);
  });
});

describe('parseDataset', () => {
  const valid = {
    Visit: [visit()],
    Diagnosis: data.Diagnosis,
    Practitioner: data.Practitioner,
  };

  it('accepts a well-formed dataset', () => {
    expect(parseDataset(valid)).toEqual(valid);
  });

  it.each([
    ['a non-object', [], 'expected an object'],
    ['a missing list', { ...valid, Visit: undefined }, 'Visit must be a list'],
    [
      'a visit without diagnoses',
      { ...valid, Visit: [{ ...visit(), diagnosis: 'x' }] },
      'diagnosis',
    ],
    ['an empty key', { ...valid, Diagnosis: [{ id: '', concealment: false }] }, 'string id'],
    [
      'a non-boolean flag',
      { ...valid, Practitioner: [{ practitioner_id: 'p', is_advertised: 'yes' }] },
      'boolean is_advertised',
    ],
  ])('rejects %s', (_name, raw, message) => {
    expect(() => parseDataset(raw)).toThrow(message);
  });
});
