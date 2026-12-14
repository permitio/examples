import { describe, expect, it } from 'vitest';
import { loadDatabaseUrl, loadHost, loadPermitConfig, loadPort } from '#src/config';

describe('loadPermitConfig', () => {
  it('reads the key and URLs, with defaults, without a trailing slash', () => {
    expect(
      loadPermitConfig({ PERMIT_API_KEY: ' key ', PERMIT_PDP_URL: 'http://pdp:7000/' }),
    ).toEqual({ apiKey: 'key', apiUrl: 'https://api.permit.io', pdpUrl: 'http://pdp:7000' });
  });

  it('refuses a missing key, naming the variable', () => {
    expect(() => loadPermitConfig({})).toThrow(/Missing PERMIT_API_KEY/);
    expect(() => loadPermitConfig({ PERMIT_API_KEY: '  ' })).toThrow(/Missing PERMIT_API_KEY/);
  });

  it('refuses a URL that is not http or https, without echoing it', () => {
    let message = '';
    try {
      loadPermitConfig({ PERMIT_API_KEY: 'k', PERMIT_PDP_URL: 'ftp://secret-host' });
    } catch (err) {
      message = String(err);
    }
    expect(message).toMatch(/Invalid PERMIT_PDP_URL/);
    expect(message).not.toContain('secret-host');
  });
});

describe('loadDatabaseUrl', () => {
  it('takes a postgres URL and defaults to localhost', () => {
    expect(loadDatabaseUrl({ DATABASE_URL: 'postgres://u:p@db:5432/deals' })).toBe(
      'postgres://u:p@db:5432/deals',
    );
    expect(loadDatabaseUrl({})).toBe('postgresql://postgres:postgres@localhost:5432/deals');
  });

  it('refuses another scheme', () => {
    expect(() => loadDatabaseUrl({ DATABASE_URL: 'mysql://db/deals' })).toThrow(
      /Invalid DATABASE_URL/,
    );
  });
});

describe('loadPort', () => {
  it('defaults to 3000 and reads a port number', () => {
    expect(loadPort({})).toBe(3000);
    expect(loadPort({ PORT: '8080' })).toBe(8080);
  });

  it.each(['0', '65536', 'abc', '80.5'])('refuses %s', (value) => {
    expect(() => loadPort({ PORT: value })).toThrow(/Invalid PORT/);
  });
});

describe('loadHost', () => {
  it('listens on 127.0.0.1 unless HOST is set', () => {
    expect(loadHost({})).toBe('127.0.0.1');
    expect(loadHost({ HOST: ' ' })).toBe('127.0.0.1');
    expect(loadHost({ HOST: '0.0.0.0' })).toBe('0.0.0.0');
  });
});
