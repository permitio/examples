import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSigningKey, signUserJwt } from '@/lib/jwt';
import { fakeClient } from '@/test/fake-permit';
import { useTemporarySigningKey } from '@/test/signing-key';

vi.mock('permitio', async (original) => ({
  ...(await original<typeof import('permitio')>()),
  Permit: (await import('@/test/fake-permit')).FakePermit,
}));

const { POST } = await import('@/app/api/approvals/route');
const { assign } = fakeClient.api.roleAssignments;
const { key } = await useTemporarySigningKey();
const carolsJwt = await signUserJwt(key, 'carol@example.com');

const post = (jwt?: string, body: unknown = { tenant: 'default' }) =>
  POST(
    new Request('http://app.test/api/approvals', {
      method: 'POST',
      headers: jwt === undefined ? {} : { authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body),
    }),
  );
const keyOf = async (response: Response) =>
  ((await response.json()) as { resourceInstanceKey: string }).resourceInstanceKey;

beforeEach(() => {
  vi.clearAllMocks();
  assign.mockReset().mockResolvedValue({} as Awaited<ReturnType<typeof assign>>);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /api/approvals', () => {
  it("makes the tenant's admin the reviewer of a new approval, and answers its key", async () => {
    const response = await post(carolsJwt);
    expect(response.status).toBe(200);
    const resourceInstanceKey = await keyOf(response);
    expect(resourceInstanceKey).toMatch(/^delete-[0-9a-f-]{36}$/u);
    expect(assign).toHaveBeenCalledExactlyOnceWith({
      user: 'alice@example.com',
      role: '_Reviewer_',
      resource_instance: `document:${resourceInstanceKey}`,
      tenant: 'default',
    });
  });

  it('gives each operation an approval of its own', async () => {
    expect(await keyOf(await post(carolsJwt))).not.toBe(await keyOf(await post(carolsJwt)));
  });

  it('takes no reviewer from the browser', async () => {
    await post(carolsJwt, { tenant: 'default', user: 'carol@example.com' });
    expect(assign).toHaveBeenCalledWith(expect.objectContaining({ user: 'alice@example.com' }));
  });

  it('answers 401 without a JWT, or with one the app did not sign', async () => {
    const forged = await signUserJwt(await generateSigningKey(), 'carol@example.com');
    expect((await post()).status).toBe(401);
    expect((await post(forged)).status).toBe(401);
    expect(assign).not.toHaveBeenCalled();
  });

  it('answers 403 for a tenant that is not of the user', async () => {
    expect((await post(carolsJwt, { tenant: 'east' })).status).toBe(403);
    expect(assign).not.toHaveBeenCalled();
  });

  it('answers 400 without a tenant, or for one that does not exist', async () => {
    expect((await post(carolsJwt, {})).status).toBe(400);
    expect((await post(carolsJwt, { tenant: 'west' })).status).toBe(400);
    expect(assign).not.toHaveBeenCalled();
  });

  it('answers 502 when Permit does not take the reviewer', async () => {
    assign.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const response = await post(carolsJwt);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Could not prepare the approval in Permit' });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });
});
