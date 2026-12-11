import { describe, expect, it } from 'vitest';
import { checkKey, idForms, normalizeIds, permissionsKey, sortedFixture } from '#e2e/fixture';

describe('checkKey', () => {
  it('names the user, action, resource and tenant, and ignores attributes', () => {
    const check = {
      user: { key: 'frodo', attributes: { current_time: 1 } },
      action: 'view',
      resource: { type: 'shipment', key: 'SHP-77001', tenant: 'shire-freight', attributes: {} },
    };
    expect(checkKey(check)).toBe('frodo view shipment:SHP-77001 shire-freight');
    const later = { ...check, user: { key: 'frodo', attributes: { current_time: 2 } } };
    expect(checkKey(later)).toBe(checkKey(check));
  });

  it('writes a type-wide check and a missing tenant as the PDP reads them', () => {
    expect(checkKey({ user: { key: 'sam' }, action: 'read', resource: { type: 'ean' } })).toBe(
      'sam read ean:* default',
    );
  });
});

describe('permissionsKey', () => {
  it('sorts the tenants, so their order does not matter', () => {
    expect(permissionsKey({ user: { key: 'merry' }, tenants: ['b', 'a'] })).toBe('merry a,b');
    expect(permissionsKey({ user: { key: 'merry' } })).toBe('merry ');
  });
});

describe('idForms', () => {
  it('gives the hex and the dashed form of a UUID, from either', () => {
    const forms = ['0578ea5d6cdf4c3885784a1fd293b4ca', '0578ea5d-6cdf-4c38-8578-4a1fd293b4ca'];
    expect(idForms(forms[0] as string)).toEqual(forms);
    expect(idForms(forms[1] as string)).toEqual(forms);
  });

  it('leaves any other id as it is', () => {
    expect(idForms('default')).toEqual(['default']);
  });
});

describe('normalizeIds', () => {
  const ids = new Map([['abc123', 'fake-project']]);

  it('replaces an id in a URL and anywhere in a JSON value', () => {
    expect(normalizeIds('/v2/facts/abc123/env/tenants', ids)).toBe(
      '/v2/facts/fake-project/env/tenants',
    );
    expect(normalizeIds({ project_id: 'abc123', rows: [{ note: 'in abc123' }] }, ids)).toEqual({
      project_id: 'fake-project',
      rows: [{ note: 'in fake-project' }],
    });
  });

  it('returns the value unchanged when there is nothing to replace', () => {
    const value = { a: 1 };
    expect(normalizeIds(value, new Map())).toBe(value);
    expect(normalizeIds(null, ids)).toBeNull();
  });
});

describe('sortedFixture', () => {
  it('orders every section by key', () => {
    const sorted = sortedFixture({
      checks: { b: true, a: false },
      permissions: { z: {}, y: {} },
      api: { 'GET /b': { status: 200, body: null }, 'GET /a': { status: 404, body: null } },
    });
    expect(Object.keys(sorted.checks)).toEqual(['a', 'b']);
    expect(Object.keys(sorted.permissions)).toEqual(['y', 'z']);
    expect(Object.keys(sorted.api)).toEqual(['GET /a', 'GET /b']);
  });
});
