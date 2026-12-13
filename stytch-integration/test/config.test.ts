import { describe, expect, it } from 'vitest';
import { loadAppConfig, loadMockStytchConfig, loadSetupConfig } from '#src/config';
import { WEBHOOK_SECRET } from '#test/helpers';

const ENV = {
  PERMIT_API_KEY: 'permit_key_test',
  STYTCH_PROJECT_ID: 'project-test-00000000-0000-0000-0000-000000000000',
  STYTCH_SECRET: 'secret-test-value',
  STYTCH_WEBHOOK_SECRET: WEBHOOK_SECRET,
};

describe('loadAppConfig', () => {
  it('fills in the defaults', () => {
    expect(loadAppConfig(ENV)).toEqual({
      port: 3000,
      dashboardPort: 3001,
      dashboardHost: '127.0.0.1',
      permitApiKey: 'permit_key_test',
      permitApiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
      stytch: {
        projectId: ENV.STYTCH_PROJECT_ID,
        secret: 'secret-test-value',
        apiUrl: 'https://test.stytch.com',
        webhookSecret: WEBHOOK_SECRET,
      },
    });
  });

  it("calls Stytch's live API for a live project, or STYTCH_API_URL", () => {
    const live = { ...ENV, STYTCH_PROJECT_ID: 'project-live-0123abcd' };
    expect(loadAppConfig(live).stytch.apiUrl).toBe('https://api.stytch.com');
    const mock = { ...ENV, STYTCH_API_URL: 'http://mock-stytch:4010/' };
    expect(loadAppConfig(mock).stytch.apiUrl).toBe('http://mock-stytch:4010');
  });

  it.each([
    [{ PERMIT_API_KEY: '' }, /^Missing PERMIT_API_KEY/],
    [{ STYTCH_SECRET: ' ' }, /^Missing STYTCH_SECRET/],
    [{ STYTCH_PROJECT_ID: 'my-project' }, /^Invalid STYTCH_PROJECT_ID/],
    [{ STYTCH_WEBHOOK_SECRET: 'plain-secret' }, /^Invalid STYTCH_WEBHOOK_SECRET/],
    [{ STYTCH_API_URL: 'ftp://stytch' }, /^Invalid STYTCH_API_URL/],
    [{ PORT: '70000' }, /^Invalid PORT/],
    [{ DASHBOARD_PORT: 'x' }, /^Invalid DASHBOARD_PORT/],
    [{ PORT: '3001' }, /DASHBOARD_PORT: it must differ from PORT/],
  ])('refuses %j, naming the variable but not its value', (change, message) => {
    const env = { ...ENV, ...change };
    expect(() => loadAppConfig(env)).toThrow(message);
    try {
      loadAppConfig(env);
    } catch (err) {
      expect(String(err)).not.toContain(WEBHOOK_SECRET.slice(6));
      expect(String(err)).not.toContain('secret-test-value');
    }
  });
});

describe('loadSetupConfig and loadMockStytchConfig', () => {
  it('need only what they use', () => {
    expect(loadSetupConfig({ PERMIT_API_KEY: 'k' })).toEqual({
      permitApiKey: 'k',
      permitApiUrl: 'https://api.permit.io',
    });
    const { PERMIT_API_KEY: _key, ...stytchOnly } = ENV;
    expect(loadMockStytchConfig(stytchOnly)).toMatchObject({
      port: 4010,
      webhookUrl: 'http://localhost:3000/webhooks/stytch',
    });
    expect(() => loadSetupConfig({})).toThrow(/^Missing PERMIT_API_KEY/);
  });
});
