import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, permitSettings } from '@/lib/config';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('permitSettings', () => {
  it('reads the API key, the API URL and the PDP URL', () => {
    expect(permitSettings()).toEqual({
      token: 'vitest-api-key',
      apiUrl: 'http://permit.test',
      pdp: 'http://pdp.test',
    });
  });

  it('defaults to Permit cloud and a local PDP', () => {
    vi.stubEnv('PERMIT_API_URL', undefined);
    vi.stubEnv('PERMIT_PDP_URL', undefined);
    expect(permitSettings()).toMatchObject({
      apiUrl: 'https://api.permit.io',
      pdp: 'http://localhost:7766',
    });
  });

  it.each([undefined, ''])('fails with a fix when the API key is %j', (value) => {
    vi.stubEnv('PERMIT_API_KEY', value);
    expect(() => permitSettings()).toThrow(ConfigError);
    expect(() => permitSettings()).toThrow(/Copy \.env\.example to \.env/);
  });
});
