import { describe, expect, it } from 'vitest';
import { parseId, parseText } from '@/lib/tasks';

describe('parseId', () => {
  it.each([
    ['1', 1],
    ['42', 42],
    ['0', undefined],
    ['-3', undefined],
    ['1.5', undefined],
    ['1e3', undefined],
    ['', undefined],
    ['99999999999999999999', undefined],
    [undefined, undefined],
    [['1', '2'], undefined],
  ])('reads %j as %j', (value, expected) => {
    expect(parseId(value)).toBe(expected);
  });
});

describe('parseText', () => {
  it('trims the text', () => {
    expect(parseText('  Buy milk ')).toBe('Buy milk');
  });

  it('accepts 200 characters and refuses 201', () => {
    expect(parseText('x'.repeat(200))).toHaveLength(200);
    expect(parseText('x'.repeat(201))).toBeUndefined();
  });

  it.each([[''], ['   '], [null], [5]])('refuses %j', (value) => {
    expect(parseText(value)).toBeUndefined();
  });
});
