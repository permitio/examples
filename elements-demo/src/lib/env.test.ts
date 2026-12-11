import { describe, expect, it } from 'vitest';
import { elementsSettings, permitSettings, required, signingKeyPath } from '@/lib/env';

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

describe('elementsSettings', () => {
  it("defaults to Permit's cloud", () => {
    expect(elementsSettings({})).toEqual({
      embedUrl: 'https://embed.permit.io',
      apiUrl: 'https://api.permit.io',
    });
  });

  it('uses PERMIT_API_URL for the browser unless PERMIT_ELEMENTS_API_URL is set', () => {
    expect(elementsSettings({ PERMIT_API_URL: 'http://api.test' }).apiUrl).toBe('http://api.test');
    expect(
      elementsSettings({
        PERMIT_API_URL: 'http://host.docker.internal:8000',
        PERMIT_ELEMENTS_API_URL: 'http://localhost:8000/',
        PERMIT_ELEMENTS_URL: 'http://localhost:3000/embed/',
      }),
    ).toEqual({ embedUrl: 'http://localhost:3000/embed', apiUrl: 'http://localhost:8000' });
  });
});

describe('signingKeyPath', () => {
  it('defaults to the data folder', () => {
    expect(signingKeyPath({})).toBe('data/jwt-signing-key.json');
    expect(signingKeyPath({ JWT_SIGNING_KEY_PATH: '/data/key.json' })).toBe('/data/key.json');
  });
});
