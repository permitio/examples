import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient } from '@/test/fake-permit';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { GET } = await import('@/app/api/permissions/route');

const get = (user?: string) =>
  GET(
    new Request(
      `http://app.test/api/permissions${user === undefined ? '' : `?user=${encodeURIComponent(user)}`}`,
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/permissions', () => {
  it("answers the PDP's allows and denies for a demo user", async () => {
    fakeClient.bulkCheck.mockResolvedValue([true, false, false]);
    const response = await get('carol@example.com');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: 'carol@example.com',
      permissions: { read: true, update: false, delete: false },
    });
  });

  it('refuses a user who is not a demo user, without asking the PDP', async () => {
    expect((await get('mallory@example.com')).status).toBe(400);
    expect((await get()).status).toBe(400);
    expect(fakeClient.bulkCheck).not.toHaveBeenCalled();
  });

  it('answers 502 when the PDP does not answer', async () => {
    fakeClient.bulkCheck.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await get('alice@example.com');
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'The PDP did not answer' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
    log.mockRestore();
  });
});
