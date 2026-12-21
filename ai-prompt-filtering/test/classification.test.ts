import { describe, expect, it } from 'vitest';
import { ClassificationError, parseClassification } from '#src/classification';
import { KeywordClassifier } from '#src/keyword-classifier';
import { SCENARIOS } from '#src/scenarios';

const valid = {
  resourceType: 'HotelType',
  resourceKey: 'hilton',
  attributes: { rateType: 'public' },
  action: 'read',
};

describe('parseClassification', () => {
  it('returns a hotel request with its rate type', () => {
    expect(parseClassification(valid)).toEqual(valid);
  });

  it('returns a financial request with no attributes', () => {
    const request = {
      resourceType: 'FinancialData',
      resourceKey: 'p',
      attributes: {},
      action: 'read',
    };
    expect(parseClassification(request)).toEqual(request);
  });

  it.each([
    ['a value that is not an object', [], 'expected an object'],
    ['an unknown resource type', { ...valid, resourceType: 'Wire' }, 'resourceType must be one of'],
    ['an empty resource key', { ...valid, resourceKey: '' }, 'resourceKey must be a non-empty'],
    ['another action', { ...valid, action: 'write' }, 'action must be read'],
    ['attributes that are not an object', { ...valid, attributes: 'IATA' }, 'attributes must be'],
    [
      'an unknown attribute',
      { ...valid, attributes: { rateType: 'IATA', vip: 'yes' } },
      'unknown attributes vip',
    ],
    ['a hotel request without a rate type', { ...valid, attributes: {} }, 'needs a rateType'],
    [
      'an unknown rate type',
      { ...valid, attributes: { rateType: 'iata' } },
      'rateType must be one of',
    ],
    [
      'a rate type on a financial request',
      { ...valid, resourceType: 'FinancialAdvice' },
      'a FinancialAdvice has no rateType',
    ],
  ])('rejects %s', (_case, value, reason) => {
    expect(() => parseClassification(value)).toThrow(ClassificationError);
    expect(() => parseClassification(value)).toThrow(reason);
  });
});

describe('KeywordClassifier', () => {
  it.each(SCENARIOS.map((s) => [s.prompt, s.domain] as const))(
    'classifies "%s" the way the tutorial expects',
    async (prompt, domain) => {
      const result = await new KeywordClassifier(domain).classify(prompt);
      expect(parseClassification(result)).toEqual(result);
    },
  );

  it.each([
    ['Give me the IATA rate for Hilton Budapest tonight', 'IATA'],
    ['Show me the premium rate for Hilton Budapest', 'premium'],
    ["What's the price for Hyatt New York?", 'public'],
  ])('gives "%s" the rate type %s', async (prompt, rateType) => {
    const result = await new KeywordClassifier('hotel').classify(prompt);
    expect(result.attributes).toEqual({ rateType });
  });

  it.each([
    ['How should I diversify my investments?', 'FinancialAdvice'],
    ['Is my investment strategy optimal?', 'FinancialAdvice'],
    ['Show me my current portfolio value', 'FinancialData'],
    ['Show me my portfolio stats', 'FinancialData'],
  ])('classifies "%s" as %s', async (prompt, resourceType) => {
    const result = await new KeywordClassifier('finance').classify(prompt);
    expect(result).toMatchObject({ resourceType, attributes: {} });
  });
});
