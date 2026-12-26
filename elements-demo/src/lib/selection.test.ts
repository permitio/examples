import { describe, expect, it } from 'vitest';
import { DEFAULT_SELECTION, hrefWith, selectionFrom, type Selection } from '@/lib/selection';

const read = (query: string, hasOidc = false) => selectionFrom(new URLSearchParams(query), hasOidc);

describe('selectionFrom', () => {
  it('reads what the query names, and takes the default for the rest', () => {
    expect(read('')).toEqual(DEFAULT_SELECTION);
    expect(
      read('user=bob@example.com&tenant=east&method=cookie&embed=iframe&scope=document'),
    ).toEqual({
      user: 'bob@example.com',
      tenant: 'east',
      method: 'cookie',
      embed: 'iframe',
      scope: 'document',
    });
  });

  it('takes the default for a value that does not exist', () => {
    expect(
      read('user=mallory@example.com&tenant=west&method=toString&embed=object&scope=all'),
    ).toEqual(DEFAULT_SELECTION);
  });

  it('takes the OIDC user only when the sign-in is configured', () => {
    expect(read('user=oidc', true).user).toBe('oidc');
    expect(read('user=oidc').user).toBe(DEFAULT_SELECTION.user);
  });

  it('has no iframe of the page for a private browser login', () => {
    expect(read('method=supportsPrivateBrowser&embed=iframe').embed).toBe('mount');
  });
});

describe('hrefWith', () => {
  it('names only what is not the default', () => {
    expect(hrefWith('/audit-logs', DEFAULT_SELECTION)).toBe('/audit-logs');
    expect(hrefWith('/audit-logs', { user: 'bob@example.com', method: 'cookie' })).toBe(
      '/audit-logs?user=bob%40example.com&method=cookie',
    );
  });

  it('gives an address that reads as the same selection', () => {
    const selection: Selection = {
      user: 'carol@example.com',
      tenant: 'east',
      method: 'header',
      embed: 'iframe',
      scope: 'document',
    };
    expect(read(hrefWith('/', selection).slice('/?'.length))).toEqual(selection);
  });
});
