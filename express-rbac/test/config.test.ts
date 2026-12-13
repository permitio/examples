import { describe, expect, test } from 'vitest';
import { loadAccessTokenSecret, loadPermitConfig, loadPort, loadSetupConfig } from '#src/config';

const KEY = 'permit_key_test';

describe('config', () => {
  test('the PDP and API URLs default to a local PDP and Permit cloud', () => {
    expect(loadSetupConfig({ PERMIT_API_KEY: KEY })).toEqual({
      apiKey: KEY,
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
    });
  });

  test('URLs lose their trailing slashes', () => {
    const env = { PERMIT_API_KEY: KEY, PERMIT_PDP_URL: 'http://pdp:7000/' };
    expect(loadPermitConfig(env).pdpUrl).toBe('http://pdp:7000');
  });

  test.each([undefined, '', '  '])('PERMIT_API_KEY %j is missing', (value) => {
    const env = value === undefined ? {} : { PERMIT_API_KEY: value };
    expect(() => loadPermitConfig(env)).toThrow(/^Missing PERMIT_API_KEY/);
  });

  test.each(['localhost:7766', 'ftp://pdp', 'not a url'])(
    'PERMIT_PDP_URL %j is invalid',
    (value) => {
      expect(() => loadPermitConfig({ PERMIT_API_KEY: KEY, PERMIT_PDP_URL: value })).toThrow(
        /^Invalid PERMIT_PDP_URL/,
      );
    },
  );

  test('an invalid PERMIT_API_URL is named without its value', () => {
    const env = { PERMIT_API_KEY: KEY, PERMIT_API_URL: 'secret-looking-value' };
    expect(() => loadSetupConfig(env)).toThrow(/^Invalid PERMIT_API_URL[^]*api\.permit\.io$/);
  });

  test('ACCESS_TOKEN_SECRET needs 32 characters', () => {
    const secret = 'a'.repeat(32);
    expect(loadAccessTokenSecret({ ACCESS_TOKEN_SECRET: secret })).toBe(secret);
    expect(() => loadAccessTokenSecret({ ACCESS_TOKEN_SECRET: 'a'.repeat(31) })).toThrow(
      /^Missing or short ACCESS_TOKEN_SECRET/,
    );
    expect(() => loadAccessTokenSecret({})).toThrow(/^Missing or short ACCESS_TOKEN_SECRET/);
  });

  test('PORT defaults to 3000 and must be a port number', () => {
    expect(loadPort({})).toBe(3000);
    expect(loadPort({ PORT: '8080' })).toBe(8080);
    for (const value of ['0', '65536', '80a', '-1', '1.5'])
      expect(() => loadPort({ PORT: value })).toThrow(/^Invalid PORT/);
  });
});
