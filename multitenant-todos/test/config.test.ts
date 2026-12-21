import { describe, expect, it } from 'vitest';
import { auth0BaseUrl, loadAppConfig, loadAuthConfig, loadPermitConfig } from '#src/config';

describe('loadPermitConfig', () => {
  it('needs an API key and defaults the URLs', () => {
    expect(() => loadPermitConfig({})).toThrow('Missing PERMIT_API_KEY');
    expect(loadPermitConfig({ PERMIT_API_KEY: ' k ' })).toEqual({
      apiKey: 'k',
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
    });
  });

  it('refuses a URL that is not http(s), without echoing it', () => {
    expect(() => loadPermitConfig({ PERMIT_API_KEY: 'k', PERMIT_PDP_URL: 'ftp://secret' })).toThrow(
      /^Invalid PERMIT_PDP_URL: expected a URL such as http:\/\/localhost:7766$/,
    );
  });
});

describe('auth0BaseUrl', () => {
  it('adds https to a bare domain and keeps an explicit one', () => {
    expect(auth0BaseUrl('example.us.auth0.com')).toBe('https://example.us.auth0.com');
    expect(auth0BaseUrl('https://login.example.com')).toBe('https://login.example.com');
    expect(auth0BaseUrl('http://localhost:9400')).toBe('http://localhost:9400');
  });

  it('allows plain http only for localhost, and no paths', () => {
    expect(() => auth0BaseUrl('http://example.us.auth0.com')).toThrow('only for localhost');
    expect(() => auth0BaseUrl('example.us.auth0.com/path')).toThrow('Invalid AUTH0_DOMAIN');
  });
});

describe('loadAuthConfig', () => {
  it('needs the domain, client ID and audience', () => {
    expect(() => loadAuthConfig({})).toThrow('Missing AUTH0_DOMAIN');
    expect(() => loadAuthConfig({ AUTH0_DOMAIN: 'a.auth0.com' })).toThrow(
      'Missing AUTH0_CLIENT_ID',
    );
    expect(
      loadAuthConfig({
        AUTH0_DOMAIN: 'a.auth0.com/',
        AUTH0_CLIENT_ID: 'c',
        AUTH0_AUDIENCE: 'https://api',
      }),
    ).toEqual({
      baseUrl: 'https://a.auth0.com',
      domain: 'a.auth0.com',
      clientId: 'c',
      audience: 'https://api',
    });
  });
});

describe('loadAppConfig', () => {
  it('defaults the port and database, and refuses a bad port', () => {
    expect(loadAppConfig({})).toEqual({ port: 3000, dbPath: 'data/todos.sqlite' });
    expect(loadAppConfig({ PORT: '8008', DB_PATH: '/data/x.sqlite' })).toEqual({
      port: 8008,
      dbPath: '/data/x.sqlite',
    });
    expect(() => loadAppConfig({ PORT: '70000' })).toThrow('Invalid PORT');
    expect(() => loadAppConfig({ PORT: '3000abc' })).toThrow('Invalid PORT');
  });
});
