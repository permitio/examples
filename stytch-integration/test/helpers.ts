import { randomUUID } from 'node:crypto';
import { Webhook } from 'standardwebhooks';
import { MEMBERS, ORGANIZATIONS, type SeedMember } from '#mock/seed';
import type { StytchClient, StytchMember } from '#src/stytch';

/** A throwaway signing secret for the tests: `whsec_` and base64. */
const TEST_KEY = Buffer.from('stytch-integration-test-secret').toString('base64');
export const WEBHOOK_SECRET = `whsec_${TEST_KEY}`;

/** Signs a body the way Stytch's sender (Svix) does, at `at`. */
export function signed(body: unknown, { secret = WEBHOOK_SECRET, at = new Date() } = {}) {
  const raw = JSON.stringify(body);
  const id = `msg_${randomUUID()}`;
  return {
    raw,
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
      'svix-signature': new Webhook(secret).sign(id, at, raw),
    },
  };
}

/** A Stytch webhook event body for a member or organization. */
export function event(
  objectType: 'member' | 'organization',
  action: 'CREATE' | 'UPDATE' | 'DELETE',
  id: string,
  extra: Record<string, unknown> = {},
) {
  return {
    project_id: 'project-test-00000000-0000-0000-0000-000000000000',
    event_id: `event-test-${randomUUID()}`,
    action,
    object_type: objectType,
    source: 'DIRECT',
    id,
    timestamp: new Date().toISOString(),
    ...extra,
  };
}

export const toStytchMember = (m: SeedMember): StytchMember => ({
  member_id: m.member_id,
  organization_id: m.organization_id,
  email_address: m.email_address,
  name: m.name,
  status: 'active',
  roles: m.roles.map((role_id) => ({ role_id })),
});

/** A Stytch client that answers from the mock's seed data, which a test may change. */
export function fakeStytch() {
  const members = new Map(MEMBERS.map((m) => [m.member_id, { ...m, roles: [...m.roles] }]));
  const organizations = new Map(ORGANIZATIONS.map((o) => [o.organization_id, { ...o }]));
  const client: StytchClient = {
    async getMember(organizationId, memberId) {
      const member = members.get(memberId);
      const organization = organizations.get(organizationId);
      if (member === undefined || organization === undefined) return undefined;
      return { member: toStytchMember(member), organization };
    },
    async getOrganization(organizationId) {
      return organizations.get(organizationId);
    },
  };
  return { client, members, organizations };
}
