import { describe, expect, it } from 'vitest';

import { loadConfig } from '#src/config';

describe('loadConfig', () => {
  it('uses the defaults when only the key is set', () => {
    expect(loadConfig({ PERMIT_API_KEY: ' key ' })).toEqual({
      port: 3000,
      apiKey: 'key',
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
      opaUrl: 'http://localhost:8181',
    });
  });

  it('reads every setting', () => {
    const config = loadConfig({
      PERMIT_API_KEY: 'key',
      PORT: '8080',
      PERMIT_API_URL: 'http://host.docker.internal:8000',
      PERMIT_PDP_URL: 'http://pdp:7000',
      OPA_URL: 'http://pdp:8181',
    });
    expect(config).toMatchObject({
      port: 8080,
      pdpUrl: 'http://pdp:7000',
      opaUrl: 'http://pdp:8181',
    });
  });

  it('needs the API key', () => {
    expect(() => loadConfig({})).toThrow('Missing PERMIT_API_KEY');
    expect(() => loadConfig({ PERMIT_API_KEY: '  ' })).toThrow('Missing PERMIT_API_KEY');
  });

  it.each(['0', '65536', '80a', '-1'])('rejects PORT=%s', (port) => {
    expect(() => loadConfig({ PERMIT_API_KEY: 'k', PORT: port })).toThrow('Invalid PORT');
  });

  it('rejects a URL that is not http(s), without echoing it', () => {
    expect(() => loadConfig({ PERMIT_API_KEY: 'k', OPA_URL: 'ftp://secret' })).toThrow(
      'Invalid OPA_URL: expected an http(s) URL such as http://localhost:8181',
    );
  });
});
