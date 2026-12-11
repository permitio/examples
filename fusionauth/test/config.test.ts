import { describe, expect, it } from 'vitest';
import { KICKSTART_CLIENT_ID, loadAppConfig, loadSetupConfig } from '#src/config';

const appEnv = {
  PERMIT_API_KEY: 'permit-key',
  FUSIONAUTH_CLIENT_SECRET: 'client-secret',
  FUSIONAUTH_WEBHOOK_SECRET: 'webhook-secret',
};

describe('loadAppConfig', () => {
  it('fills in the local defaults', () => {
    const config = loadAppConfig(appEnv);
    expect(config).toMatchObject({
      port: 3000,
      appUrl: 'http://localhost:3000',
      permitApiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
      fusionAuth: {
        url: 'http://localhost:9011',
        internalUrl: 'http://localhost:9011',
        clientId: KICKSTART_CLIENT_ID,
        clientSecret: 'client-secret',
      },
      webhookSecret: 'webhook-secret',
    });
    expect(config.sessionSecret).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads the Compose values and drops trailing slashes', () => {
    const config = loadAppConfig({
      ...appEnv,
      PORT: '8080',
      APP_URL: 'http://localhost:3218/',
      FUSIONAUTH_INTERNAL_URL: 'http://fusionauth:9011',
      SESSION_SECRET: 'fixed',
    });
    expect(config.port).toBe(8080);
    expect(config.appUrl).toBe('http://localhost:3218');
    expect(config.fusionAuth.internalUrl).toBe('http://fusionauth:9011');
    expect(config.sessionSecret).toBe('fixed');
  });

  it.each(['PERMIT_API_KEY', 'FUSIONAUTH_CLIENT_SECRET', 'FUSIONAUTH_WEBHOOK_SECRET'])(
    'names a missing %s',
    (name) => {
      expect(() => loadAppConfig({ ...appEnv, [name]: ' ' })).toThrow(`Missing ${name}`);
    },
  );

  it.each([
    ['PORT', '0'],
    ['PORT', '3000x'],
    ['APP_URL', 'localhost:3000'],
    ['FUSIONAUTH_URL', 'ftp://x'],
  ])('refuses %s=%s without echoing it', (name, value) => {
    expect(() => loadAppConfig({ ...appEnv, [name]: value })).toThrow(`Invalid ${name}`);
  });
});

describe('loadSetupConfig', () => {
  it('reads FusionAuth from inside Compose when it is set', () => {
    expect(
      loadSetupConfig({
        PERMIT_API_KEY: 'k',
        FUSIONAUTH_API_KEY: 'fa',
        FUSIONAUTH_INTERNAL_URL: 'http://fusionauth:9011',
      }),
    ).toEqual({
      permitApiKey: 'k',
      permitApiUrl: 'https://api.permit.io',
      fusionAuthUrl: 'http://fusionauth:9011',
      fusionAuthApiKey: 'fa',
    });
  });

  it('needs the FusionAuth API key', () => {
    expect(() => loadSetupConfig({ PERMIT_API_KEY: 'k' })).toThrow('Missing FUSIONAUTH_API_KEY');
  });
});
