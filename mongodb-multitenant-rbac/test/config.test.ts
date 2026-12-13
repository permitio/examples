import { describe, expect, it } from 'vitest';
import { loadAppConfig, loadJwtSecret, loadMongodbUri, loadPermitConfig } from '#src/config';

describe('loadPermitConfig', () => {
  it('reads the key and defaults the URLs', () => {
    expect(loadPermitConfig({ PERMIT_API_KEY: ' key ' })).toEqual({
      apiKey: 'key',
      apiUrl: 'https://api.permit.io',
      pdpUrl: 'http://localhost:7766',
    });
  });

  it('strips trailing slashes', () => {
    const config = loadPermitConfig({
      PERMIT_API_KEY: 'key',
      PERMIT_API_URL: 'http://host.docker.internal:8000/',
      PERMIT_PDP_URL: 'http://pdp:7000//',
    });
    expect(config.apiUrl).toBe('http://host.docker.internal:8000');
    expect(config.pdpUrl).toBe('http://pdp:7000');
  });

  it('fails without a key, naming the variable', () => {
    expect(() => loadPermitConfig({})).toThrow('Missing PERMIT_API_KEY');
    expect(() => loadPermitConfig({ PERMIT_API_KEY: '  ' })).toThrow('Missing PERMIT_API_KEY');
  });

  it('fails on a URL that is not http(s), without echoing it', () => {
    expect(() => loadPermitConfig({ PERMIT_API_KEY: 'k', PERMIT_PDP_URL: 'ftp://secret' })).toThrow(
      /^Invalid PERMIT_PDP_URL: expected a URL such as http:\/\/localhost:7766$/,
    );
  });
});

describe('loadMongodbUri', () => {
  it('defaults to a local MongoDB and accepts Atlas URIs', () => {
    expect(loadMongodbUri({})).toBe('mongodb://localhost:27017/support-desk?directConnection=true');
    expect(loadMongodbUri({ MONGODB_URI: 'mongodb+srv://u:p@cluster.example/db' })).toBe(
      'mongodb+srv://u:p@cluster.example/db',
    );
  });

  it('fails on a URI that is not MongoDB, without echoing it', () => {
    expect(() => loadMongodbUri({ MONGODB_URI: 'postgres://u:p@db' })).toThrow(
      /^Invalid MONGODB_URI: expected a URL such as mongodb:\/\/localhost/,
    );
  });
});

describe('loadJwtSecret', () => {
  it('needs at least 32 characters', () => {
    expect(() => loadJwtSecret({})).toThrow('Missing or short JWT_SECRET');
    expect(() => loadJwtSecret({ JWT_SECRET: 'x'.repeat(31) })).toThrow('openssl rand -hex 32');
    expect(loadJwtSecret({ JWT_SECRET: 'x'.repeat(32) })).toHaveLength(32);
  });
});

describe('loadAppConfig', () => {
  it('reads the port', () => {
    expect(loadAppConfig({}).port).toBe(3000);
    expect(loadAppConfig({ PORT: '8080' }).port).toBe(8080);
  });

  it.each(['0', '65536', '3000x', '-1'])('refuses PORT=%s', (value) => {
    expect(() => loadAppConfig({ PORT: value })).toThrow('Invalid PORT');
  });
});
