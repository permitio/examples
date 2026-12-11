import { describe, expect, it } from 'vitest';
import { loadAppConfig, loadSetupConfig } from '#src/config';

const SENTINEL = 'sentinel-never-shown';

const VALID = {
  PERMIT_API_KEY: SENTINEL,
  COGNITO_USER_POOL_ID: 'eu-central-1_AbC123',
  COGNITO_CLIENT_ID: 'abc123client',
  COGNITO_DOMAIN: 'https://my-app.auth.eu-central-1.amazoncognito.com/',
};

describe('loadAppConfig', () => {
  it('reads the settings, with defaults for Permit and the port', () => {
    expect(loadAppConfig(VALID)).toEqual({
      port: 3000,
      apiKey: SENTINEL,
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
      cognito: {
        userPoolId: 'eu-central-1_AbC123',
        clientId: 'abc123client',
        domain: 'https://my-app.auth.eu-central-1.amazoncognito.com',
      },
    });
  });

  it('reads the overrides', () => {
    const config = loadAppConfig({
      ...VALID,
      PORT: '8080',
      PERMIT_API_URL: 'http://host.docker.internal:8000',
      PERMIT_PDP_URL: 'http://pdp:7000',
    });
    expect(config).toMatchObject({
      port: 8080,
      apiUrl: 'http://host.docker.internal:8000',
      pdpUrl: 'http://pdp:7000',
    });
  });

  it.each([
    ['PERMIT_API_KEY', /Missing PERMIT_API_KEY/],
    ['COGNITO_USER_POOL_ID', /Missing COGNITO_USER_POOL_ID/],
    ['COGNITO_CLIENT_ID', /Missing COGNITO_CLIENT_ID/],
    ['COGNITO_DOMAIN', /Missing COGNITO_DOMAIN/],
  ])('fails without %s', (name, message) => {
    expect(() => loadAppConfig({ ...VALID, [name]: '  ' })).toThrow(message);
  });

  it.each([
    [{ COGNITO_USER_POOL_ID: 'my-pool' }, /Invalid COGNITO_USER_POOL_ID/],
    [{ COGNITO_DOMAIN: 'my-app.auth.us-east-1.amazoncognito.com' }, /Invalid COGNITO_DOMAIN/],
    [{ COGNITO_DOMAIN: 'http://my-app.example.com' }, /Cognito domains are https/],
    [
      { COGNITO_DOMAIN: 'https://my-app.example.com/x;script-src *' },
      /Invalid COGNITO_DOMAIN: expected only/,
    ],
    [{ COGNITO_DOMAIN: 'https://my-app.example.com?a=b' }, /Invalid COGNITO_DOMAIN: expected only/],
    [{ PERMIT_PDP_URL: 'ftp://pdp' }, /Invalid PERMIT_PDP_URL/],
    [{ PORT: '0' }, /Invalid PORT/],
    [{ PORT: '3000abc' }, /Invalid PORT/],
  ])('refuses %j', (override, message) => {
    expect(() => loadAppConfig({ ...VALID, ...override })).toThrow(message);
  });

  it('never puts the API key in an error', () => {
    try {
      loadAppConfig({ ...VALID, PERMIT_PDP_URL: SENTINEL });
      expect.unreachable();
    } catch (err) {
      expect(String(err)).not.toContain(SENTINEL);
    }
  });
});

describe('loadSetupConfig', () => {
  it('needs only the Permit settings', () => {
    expect(loadSetupConfig({ PERMIT_API_KEY: SENTINEL })).toEqual({
      apiKey: SENTINEL,
      apiUrl: 'https://api.permit.io',
    });
  });

  it('fails without PERMIT_API_KEY', () => {
    expect(() => loadSetupConfig({})).toThrow(/Missing PERMIT_API_KEY/);
  });
});
