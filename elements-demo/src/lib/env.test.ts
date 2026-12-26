import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  deploymentSettings,
  oidcSettings,
  permitSettings,
  required,
  signingKeyPath,
} from '@/lib/env';

describe('permitSettings', () => {
  it('reads the key and URLs, without trailing slashes', () => {
    expect(
      permitSettings({
        PERMIT_API_KEY: 'k',
        PERMIT_API_URL: 'http://localhost:8000/',
        PERMIT_PDP_URL: 'http://pdp:7000/',
      }),
    ).toEqual({ apiKey: 'k', apiUrl: 'http://localhost:8000', pdpUrl: 'http://pdp:7000' });
  });

  it("defaults to Permit's cloud API and a PDP on localhost", () => {
    expect(permitSettings({ PERMIT_API_KEY: 'k' })).toEqual({
      apiKey: 'k',
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
    });
  });

  it('names the missing variable when the key is unset or blank', () => {
    expect(() => permitSettings({})).toThrow('PERMIT_API_KEY is not set');
    expect(() => required({ PERMIT_API_KEY: '  ' }, 'PERMIT_API_KEY')).toThrow(
      'PERMIT_API_KEY is not set',
    );
  });
});

describe('deploymentSettings', () => {
  it("leaves Permit's cloud to the Elements SDK", () => {
    expect(deploymentSettings({ PERMIT_ELEMENTS_API_URL: '' })).toEqual({});
  });

  it('gives no Elements address with the settings of .env.example', () => {
    const example = parseEnv(readFileSync('.env.example', 'utf8'));
    expect(deploymentSettings(example)).toEqual({ permitApiUrl: 'https://api.permit.io' });
  });

  it('gives no Elements address with the default of docker-compose.yml', () => {
    const compose = readFileSync('docker-compose.yml', 'utf8');
    expect(compose).toMatch(/PERMIT_ELEMENTS_URL: \$\{PERMIT_ELEMENTS_URL:-\}$/m);
  });

  it('uses PERMIT_API_URL for the browser unless PERMIT_ELEMENTS_API_URL is set', () => {
    expect(deploymentSettings({ PERMIT_API_URL: 'http://api.test' }).permitApiUrl).toBe(
      'http://api.test',
    );
    expect(
      deploymentSettings({
        PERMIT_API_URL: 'http://host.docker.internal:8000',
        PERMIT_ELEMENTS_API_URL: 'http://localhost:8000',
        PERMIT_ELEMENTS_URL: 'http://localhost:3000/embed',
      }),
    ).toEqual({ permitApiUrl: 'http://localhost:8000', embedUrl: 'http://localhost:3000/embed' });
  });

  it('leaves the API address out when only PERMIT_ELEMENTS_URL is set, so login() reports it', () => {
    expect(
      deploymentSettings({
        PERMIT_API_URL: 'http://host.docker.internal:8000',
        PERMIT_ELEMENTS_URL: 'http://localhost:3000',
      }),
    ).toEqual({ embedUrl: 'http://localhost:3000' });
  });
});

describe('signingKeyPath', () => {
  it('defaults to the data folder', () => {
    expect(signingKeyPath({})).toBe('data/jwt-signing-key.json');
    expect(signingKeyPath({ JWT_SIGNING_KEY_PATH: '/data/key.json' })).toBe('/data/key.json');
  });
});

describe('oidcSettings', () => {
  it('is null when neither the issuer nor the client ID is set: the sign-in is opt-in', () => {
    expect(oidcSettings({})).toBeNull();
    expect(oidcSettings({ OIDC_ISSUER: ' ', OIDC_CLIENT_ID: '' })).toBeNull();
  });

  it('keeps the issuer exactly as set, trailing slash included', () => {
    expect(
      oidcSettings({ OIDC_ISSUER: 'https://tenant.us.auth0.com/', OIDC_CLIENT_ID: 'abc' }),
    ).toEqual({ issuer: 'https://tenant.us.auth0.com/', clientId: 'abc', jwksUrl: undefined });
  });

  it('reads the JWKS URL override', () => {
    expect(
      oidcSettings({
        OIDC_ISSUER: 'http://localhost:8080/realms/demo',
        OIDC_CLIENT_ID: 'elements-demo',
        OIDC_JWKS_URL: 'http://keycloak:8080/realms/demo/protocol/openid-connect/certs',
      })?.jwksUrl,
    ).toBe('http://keycloak:8080/realms/demo/protocol/openid-connect/certs');
  });

  it('throws when only one of the issuer and the client ID is set', () => {
    expect(() => oidcSettings({ OIDC_ISSUER: 'https://idp.test/' })).toThrow(
      'Set both OIDC_ISSUER and OIDC_CLIENT_ID',
    );
    expect(() => oidcSettings({ OIDC_CLIENT_ID: 'abc' })).toThrow('Set both');
  });
});
