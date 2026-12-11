import { describe, expect, it } from 'vitest';
import { loadAppConfig, loadSetupConfig } from '#src/config';

const key = { PERMIT_API_KEY: 'test-key' };

describe('loadAppConfig', () => {
  it('uses the defaults the README gives', () => {
    expect(loadAppConfig(key)).toEqual({
      apiKey: 'test-key',
      pdpUrl: 'http://localhost:7766',
      openaiApiKey: undefined,
      openaiModel: 'gpt-6-luna',
    });
  });

  it('reads every variable', () => {
    const env = {
      ...key,
      PDP_URL: 'http://pdp:7000',
      OPENAI_API_KEY: ' sk-test ',
      OPENAI_MODEL: 'gpt-6.2-astra',
    };
    expect(loadAppConfig(env)).toEqual({
      apiKey: 'test-key',
      pdpUrl: 'http://pdp:7000',
      openaiApiKey: 'sk-test',
      openaiModel: 'gpt-6.2-astra',
    });
  });

  it('treats an empty OPENAI_API_KEY as not set', () => {
    expect(loadAppConfig({ ...key, OPENAI_API_KEY: '  ' }).openaiApiKey).toBeUndefined();
  });

  it.each([{}, { PERMIT_API_KEY: ' ' }])('fails without PERMIT_API_KEY (%o)', (env) => {
    expect(() => loadAppConfig(env)).toThrow('Missing PERMIT_API_KEY');
  });

  it('rejects a PDP_URL that is not http(s), without echoing it', () => {
    expect(() => loadAppConfig({ ...key, PDP_URL: 'localhost:7766' })).toThrow(
      'Invalid PDP_URL: expected an http(s) URL such as http://localhost:7766',
    );
  });
});

describe('loadSetupConfig', () => {
  it('defaults to Permit cloud and the local PDP', () => {
    expect(loadSetupConfig(key)).toEqual({
      apiKey: 'test-key',
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
    });
  });

  it('takes a local Permit backend', () => {
    const env = { ...key, PERMIT_API_URL: 'http://host.docker.internal:8000' };
    expect(loadSetupConfig(env).apiUrl).toBe('http://host.docker.internal:8000');
  });

  it('rejects a PERMIT_API_URL that is not http(s)', () => {
    expect(() => loadSetupConfig({ ...key, PERMIT_API_URL: 'ftp://x' })).toThrow(
      'Invalid PERMIT_API_URL',
    );
  });
});
