import { afterEach, describe, expect, it, vi } from 'vitest';
import { permissionAnswer } from '@/lib/permission-answer';
import { fakePermit } from '#test/permit-fake';

const USER = { key: 'blog-user', email: 'blog-user@example.com' };

async function answer(operation: string | null, check?: () => Promise<boolean>) {
  const { fake } = fakePermit();
  if (check !== undefined) fake.check.mockImplementationOnce(check);
  const response = await permissionAnswer(fake, USER, operation);
  return { response, body: (await response.json()) as unknown, fake };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/getPermissions.json', () => {
  it('answers permitted when Permit allows the operation', async () => {
    const { response, body, fake } = await answer('update', async () => true);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(body).toEqual({ status: 'permitted', user: 'blog-user', operation: 'update' });
    expect(fake.check).toHaveBeenCalledWith('blog-user', 'update', {
      type: 'Blog',
      tenant: 'blog-tenant',
    });
  });

  it('answers not-permitted when Permit denies it', async () => {
    const { response, body } = await answer('delete', async () => false);
    expect(response.status).toBe(200);
    expect(body).toEqual({ status: 'not-permitted', user: 'blog-user', operation: 'delete' });
  });

  it.each([null, '', 'create', 'DELETE'])(
    'answers 400 without asking Permit for the operation %j',
    async (operation) => {
      const { response, body, fake } = await answer(operation);
      expect(response.status).toBe(400);
      expect(body).toEqual({ problem: 'operation must be one of: read, update, delete' });
      expect(fake.check).not.toHaveBeenCalled();
    },
  );

  it('answers 502 and logs the reason when the PDP gives no answer', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { response, body } = await answer('update', async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:7766');
    });
    expect(response.status).toBe(502);
    expect(body).toEqual({ problem: 'the permission check failed: the PDP gave no answer' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });
});
