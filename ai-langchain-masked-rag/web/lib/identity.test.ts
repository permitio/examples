import { describe, expect, it } from 'vitest';

import { appearanceFrom, personaFrom } from '@/lib/identity';

describe('personaFrom', () => {
  it.each([undefined, '', 'mallory', 'CALLUM', 'sefa '])('gives callum for %j', (cookie) => {
    expect(personaFrom(cookie)).toBe('callum');
  });

  it.each(['callum', 'ines', 'noor', 'odalys', 'sefa'])('keeps %s', (key) => {
    expect(personaFrom(key)).toBe(key);
  });
});

describe('appearanceFrom', () => {
  it.each([
    [undefined, 'light'],
    ['dark', 'dark'],
    ['light', 'light'],
    ['purple', 'light'],
  ])('reads %j as %s', (cookie, appearance) => {
    expect(appearanceFrom(cookie)).toBe(appearance);
  });
});
