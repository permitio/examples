import { describe, expect, it } from 'vitest';
import { loadConfig } from '#src/config';

const KEY = 'test-api-key-not-a-secret';

describe('loadConfig', () => {
  it('uses the defaults when only the API key is set', () => {
    expect(loadConfig({ PERMIT_API_KEY: KEY })).toEqual({
      apiKey: KEY,
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
      opaUrl: 'http://localhost:8181',
    });
  });

  it('reads every setting and drops trailing slashes', () => {
    const config = loadConfig({
      PERMIT_API_KEY: ` ${KEY} `,
      PERMIT_API_URL: 'http://host.docker.internal:8000/',
      PERMIT_PDP_URL: 'http://pdp:7000',
      OPA_URL: 'http://pdp:8181//',
    });
    expect(config).toEqual({
      apiKey: KEY,
      apiUrl: 'http://host.docker.internal:8000',
      pdpUrl: 'http://pdp:7000',
      opaUrl: 'http://pdp:8181',
    });
  });

  it.each([undefined, '', '  '])('fails without PERMIT_API_KEY (%j)', (value) => {
    const env = value === undefined ? {} : { PERMIT_API_KEY: value };
    expect(() => loadConfig(env)).toThrow(/^Missing PERMIT_API_KEY: set PERMIT_API_KEY/);
  });

  it.each(['OPA_URL', 'PERMIT_PDP_URL', 'PERMIT_API_URL'])(
    'names %s, not its value, when it is no http(s) URL',
    (name) => {
      const run = () => loadConfig({ PERMIT_API_KEY: KEY, [name]: 'ftp://secret-host' });
      expect(run).toThrow(new RegExp(`^Invalid ${name}: expected an http\\(s\\) URL`));
      expect(run).not.toThrow(/secret-host/);
    },
  );
});
