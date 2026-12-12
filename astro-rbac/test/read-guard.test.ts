import { afterEach, describe, expect, it, vi } from 'vitest';
import { readGuard } from '@/lib/read-guard';
import { fakePermit } from '#test/permit-fake';

const USER = { key: 'blog-user', email: 'blog-user@example.com' };
const PAGE = new Response('the page');

function setup(check?: () => Promise<boolean>) {
  const { fake } = fakePermit();
  if (check !== undefined) fake.check.mockImplementationOnce(check);
  const next = vi.fn(async () => PAGE);
  return { fake, next };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readGuard', () => {
  it.each(['/', '/blog/first', '/blog/missing'])(
    'renders %s when Permit lets the user read blogs',
    async (path) => {
      const { fake, next } = setup(async () => true);
      await expect(readGuard(fake, USER, path, next)).resolves.toBe(PAGE);
      expect(fake.check).toHaveBeenCalledWith('blog-user', 'read', {
        type: 'Blog',
        tenant: 'blog-tenant',
      });
    },
  );

  it.each(['/api/getPermissions.json', '/_astro/client.js', '/images/a.jpg', '/favicon.svg'])(
    'passes %s through without a check',
    async (path) => {
      const { fake, next } = setup();
      await expect(readGuard(fake, USER, path, next)).resolves.toBe(PAGE);
      expect(fake.check).not.toHaveBeenCalled();
    },
  );

  it('answers 403 and skips the page when Permit denies read', async () => {
    const { fake, next } = setup(async () => false);
    const response = await readGuard(fake, USER, '/blog/first', next);
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('Permit does not let blog-user read blogs');
    expect(next).not.toHaveBeenCalled();
  });

  it('answers 502 when the PDP gives no answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { fake, next } = setup(async () => {
      throw new Error('timeout');
    });
    const response = await readGuard(fake, USER, '/', next);
    expect(response.status).toBe(502);
    expect(next).not.toHaveBeenCalled();
  });
});
