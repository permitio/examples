import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/users/route';
import { apiError, fakePermitApi, type FakePermit } from '@/test/fake-permit';

let fake: FakePermit;

vi.mock('@/lib/permit', () => ({ permit: () => ({ api: fake.api }) }));

beforeEach(() => {
  fake = fakePermitApi();
});

describe('GET /api/users', () => {
  it("lists the environment's users with their roles in the default tenant", async () => {
    fake.seed.user({
      key: 'bob',
      first_name: 'Bob',
      last_name: 'Editor',
      email: 'bob@example.com',
    });
    fake.seed.user({ key: 'alice', email: 'alice@example.com' });
    fake.seed.assignment({ user: 'bob', role: 'editor', tenant: 'default' });
    fake.seed.assignment({ user: 'bob', role: 'admin', tenant: 'other-tenant' });

    const response = await GET();

    expect(await response.json()).toEqual([
      { key: 'alice', email: 'alice@example.com', firstName: '', lastName: '', roles: [] },
      {
        key: 'bob',
        email: 'bob@example.com',
        firstName: 'Bob',
        lastName: 'Editor',
        roles: ['editor'],
      },
    ]);
  });

  it('answers 500 when Permit fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fake.api.users.list = async () => {
      throw apiError(401);
    };

    const response = await GET();

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: 'Could not list the users in Permit' });
  });
});
