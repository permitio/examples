import { describe, expect, it } from 'vitest';
import { inviteUser } from '@/setup/invitation';
import type { ApiRequest } from '@/setup/permit-rest';
import { fakeRestClient } from '@/test/fake-rest';

const scope = { project: 'p1', environment: 'e1' };
const erin = {
  email: 'erin@example.com',
  firstName: 'Erin',
  lastName: 'Invited',
  role: 'viewer',
  tenant: 'default',
};

/** Permit with these invitations. A role or tenant has its key and `-id` as its id. */
function permitWith(invites: { id: string; email: string }[]) {
  return fakeRestClient(({ method, path }: ApiRequest) => {
    if (method === 'POST') return { status: 200, body: { id: 'new-invite' } };
    if (path.includes('/user_invites?')) return { status: 200, body: { data: invites } };
    return { status: 200, body: { id: `${path.split('/').at(-1)}-id` } };
  });
}

describe('inviteUser', () => {
  it('invites the user to the role in the tenant, and gives the code of the link', async () => {
    const { client, sent } = permitWith([]);
    await expect(inviteUser(client, scope, erin)).resolves.toBe('new-invite');
    expect(sent.at(-1)).toEqual({
      method: 'POST',
      path: '/v2/facts/p1/e1/user_invites',
      body: {
        email: 'erin@example.com',
        first_name: 'Erin',
        last_name: 'Invited',
        role_id: 'viewer-id',
        tenant_id: 'default-id',
        status: 'pending',
        key: null,
        resource_instance_id: null,
      },
    });
  });

  it('keeps the invitation that the user has', async () => {
    const { client, sent } = permitWith([
      { id: 'of-another', email: 'erin@example.com.test' },
      { id: 'of-erin', email: 'erin@example.com' },
    ]);
    await expect(inviteUser(client, scope, erin)).resolves.toBe('of-erin');
    expect(sent.map(({ method }) => method)).toEqual(['GET']);
  });
});
