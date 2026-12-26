import { z } from 'zod';
import type { ApiRequest, EnvironmentScope, PermitRestClient } from '@/setup/permit-rest';

const withId = z.object({ id: z.string() });
const inviteList = z.object({
  data: z.array(withId.extend({ email: z.string() })),
});

export interface NewInvitation {
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  tenant: string;
}

/**
 * Invites a user to a role in a tenant, as the User Management element does for a new member. Gives
 * the `invite_code` of the invitation. A user who has an invitation to the tenant keeps it, so
 * setup can run again.
 */
export async function inviteUser(
  client: PermitRestClient,
  { project, environment }: EnvironmentScope,
  { email, firstName, lastName, role, tenant }: NewInvitation,
): Promise<string> {
  const facts = `/v2/facts/${project}/${environment}`;
  const idFrom = async (request: ApiRequest) => withId.parse((await client.send(request)).body).id;

  const query = new URLSearchParams({ search: email, tenant, per_page: '100' });
  const path = `${facts}/user_invites`;
  const { body } = await client.send({ method: 'GET', path: `${path}?${query.toString()}` });
  const existing = inviteList.parse(body).data.find((invite) => invite.email === email);
  if (existing !== undefined) return existing.id;

  const roles = `/v2/schema/${project}/${environment}/roles`;
  const invite = {
    email,
    first_name: firstName,
    last_name: lastName,
    role_id: await idFrom({ method: 'GET', path: `${roles}/${role}` }),
    tenant_id: await idFrom({ method: 'GET', path: `${facts}/tenants/${tenant}` }),
    status: 'pending',
    // Without a key, only a user whose JWT has this email address, verified, can accept.
    key: null,
    resource_instance_id: null,
  };
  return idFrom({ method: 'POST', path, body: invite });
}
