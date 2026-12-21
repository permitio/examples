import { Permit } from 'permitio';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('permitio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('permitio')>()),
  Permit: vi.fn(function Permit() {
    return {};
  }),
}));

/** A fresh copy of the module, which makes its client when it loads. */
const loadClient = async () => (await import('#server/utils/permit')).permit;

beforeEach(() => {
  vi.resetModules();
  vi.mocked(Permit).mockClear();
  vi.stubEnv('NUXT_PERMIT_TOKEN', 'test-api-key');
  vi.stubEnv('NUXT_PERMIT_PDP', 'http://pdp:7000');
  vi.stubEnv('NUXT_PERMIT_API_URL', 'http://host.docker.internal:8000');
});
afterEach(() => vi.unstubAllEnvs());

describe('the Permit client', () => {
  it("is made from Nuxt's runtime config, with the SDK log off", async () => {
    await loadClient();

    expect(Permit).toHaveBeenCalledWith({
      token: 'test-api-key',
      pdp: 'http://pdp:7000',
      apiUrl: 'http://host.docker.internal:8000',
      log: { level: 'silent' },
    });
  });

  it('fails at startup with a pointer when NUXT_PERMIT_TOKEN is missing', async () => {
    vi.stubEnv('NUXT_PERMIT_TOKEN', '');

    await expect(loadClient()).rejects.toThrow('NUXT_PERMIT_TOKEN is not set.');
    expect(Permit).not.toHaveBeenCalled();
  });
});
