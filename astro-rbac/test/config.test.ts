import { describe, expect, it } from 'vitest';
import { ConfigError, permitSettings } from '@/lib/config';

describe('permitSettings', () => {
  it('fails with how to fix it when PERMIT_API_KEY is missing or empty', () => {
    expect(() => permitSettings({})).toThrow(ConfigError);
    expect(() => permitSettings({ PERMIT_API_KEY: '' })).toThrow(/Copy \.env\.example to \.env/);
  });

  it("defaults to Permit's API and cloud PDP, also for empty values", () => {
    expect(permitSettings({ PERMIT_API_KEY: 'key', PERMIT_PDP_URL: '' })).toEqual({
      token: 'key',
      apiUrl: 'https://api.permit.io',
      pdp: 'https://cloudpdp.api.permit.io',
    });
  });

  it('uses the URLs it is given', () => {
    const settings = permitSettings({
      PERMIT_API_KEY: 'key',
      PERMIT_API_URL: 'http://host.docker.internal:8000',
      PERMIT_PDP_URL: 'http://pdp:7000',
    });
    expect(settings.apiUrl).toBe('http://host.docker.internal:8000');
    expect(settings.pdp).toBe('http://pdp:7000');
  });
});
