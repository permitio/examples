import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  appUrl,
  authSecretPath,
  databasePath,
  elementsDeployment,
  permitSettings,
  publicUrl,
  skipPermitSetup,
  webhookSecret,
} from '@/lib/env';

describe('permitSettings', () => {
  it('requires the API key and says where to set it', () => {
    expect(() => permitSettings({})).toThrow('PERMIT_API_KEY is not set');
    expect(() => permitSettings({ PERMIT_API_KEY: '  ' })).toThrow('PERMIT_API_KEY is not set');
  });

  it('defaults to Permit SaaS and a local PDP, and drops trailing slashes', () => {
    expect(permitSettings({ PERMIT_API_KEY: 'k' })).toEqual({
      apiKey: 'k',
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
    });
    expect(
      permitSettings({
        PERMIT_API_KEY: 'k',
        PERMIT_API_URL: 'http://host.docker.internal:8000/',
        PERMIT_PDP_URL: 'http://pdp:7000/',
      }),
    ).toEqual({
      apiKey: 'k',
      apiUrl: 'http://host.docker.internal:8000',
      pdpUrl: 'http://pdp:7000',
    });
  });
});

describe('file and URL settings', () => {
  it('keeps the generated auth secret next to the database', () => {
    expect(databasePath({})).toBe('data/mesa-verde.db');
    expect(authSecretPath({ DATABASE_PATH: '/data/mesa-verde.db' })).toBe('/data/auth-secret');
  });

  it('treats an unset or blank PUBLIC_URL and WEBHOOK_SECRET as off', () => {
    expect(publicUrl({ PUBLIC_URL: ' ' })).toBeUndefined();
    expect(webhookSecret({})).toBeUndefined();
    expect(publicUrl({ PUBLIC_URL: 'https://bank.example/' })).toBe('https://bank.example');
    expect(appUrl({})).toBe('http://localhost:3000');
  });

  it('runs the Permit setup steps unless SETUP_SKIP_PERMIT is exactly true', () => {
    expect(skipPermitSetup({})).toBe(false);
    expect(skipPermitSetup({ SETUP_SKIP_PERMIT: '1' })).toBe(false);
    expect(skipPermitSetup({ SETUP_SKIP_PERMIT: 'false' })).toBe(false);
    expect(skipPermitSetup({ SETUP_SKIP_PERMIT: ' true ' })).toBe(true);
  });
});

describe('elementsDeployment', () => {
  it("leaves Permit's cloud to the Elements SDK", () => {
    expect(elementsDeployment({ PERMIT_ELEMENTS_API_URL: '' })).toEqual({});
  });

  it('gives no Elements address with the settings of .env.example', () => {
    const example = parseEnv(readFileSync('.env.example', 'utf8'));
    expect(elementsDeployment(example)).toEqual({ permitApiUrl: 'https://api.permit.io' });
  });

  it('gives no Elements address with the default of docker-compose.yml', () => {
    const compose = readFileSync('docker-compose.yml', 'utf8');
    expect(compose).toMatch(/PERMIT_ELEMENTS_URL: \$\{PERMIT_ELEMENTS_URL:-\}$/m);
  });

  it('uses the browser-facing API URL when the server reaches Permit at another one', () => {
    const serverOnly = { PERMIT_API_URL: 'http://host.docker.internal:8000' };
    expect(elementsDeployment(serverOnly).permitApiUrl).toBe('http://host.docker.internal:8000');
    expect(
      elementsDeployment({
        ...serverOnly,
        PERMIT_ELEMENTS_API_URL: 'http://localhost:8000',
        PERMIT_ELEMENTS_URL: 'http://localhost:3000/embed',
      }),
    ).toEqual({ permitApiUrl: 'http://localhost:8000', embedUrl: 'http://localhost:3000/embed' });
  });

  it('leaves the API address out when only PERMIT_ELEMENTS_URL is set, so login() reports it', () => {
    expect(
      elementsDeployment({
        PERMIT_API_URL: 'http://host.docker.internal:8000',
        PERMIT_ELEMENTS_URL: 'http://localhost:3000',
      }),
    ).toEqual({ embedUrl: 'http://localhost:3000' });
  });
});
