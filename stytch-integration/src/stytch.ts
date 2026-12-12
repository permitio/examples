import type { StytchConfig } from '#src/config';

/** The parts of a Stytch B2B member the sync uses. Stytch sends many more fields. */
export interface StytchMember {
  member_id: string;
  organization_id: string;
  email_address: string;
  name: string;
  status: string;
  /** Every role the member has, whether assigned directly, by email domain or by SSO. */
  roles: { role_id: string }[];
}

/** The parts of a Stytch organization the sync uses. */
export interface StytchOrganization {
  organization_id: string;
  organization_name: string;
}

/** What the sync asks Stytch. Tests and the mock replace it. */
export interface StytchClient {
  /** The member and its organization, or `undefined` when Stytch has no such member. */
  getMember(
    organizationId: string,
    memberId: string,
  ): Promise<{ member: StytchMember; organization: StytchOrganization } | undefined>;
  /** The organization, or `undefined` when Stytch has no such organization. */
  getOrganization(organizationId: string): Promise<StytchOrganization | undefined>;
}

/** Stytch could not answer. */
export class StytchError extends Error {
  override name = 'StytchError';
}

const TIMEOUT_MS = 10_000;

/**
 * A client for the two Stytch B2B API calls the sync makes, authenticated with the project ID and
 * secret (HTTP Basic). Stytch's Node SDK makes the same calls; plain `fetch` keeps the example's
 * dependencies down and lets STYTCH_API_URL point at the mock.
 */
export function createStytchClient({ projectId, secret, apiUrl }: StytchConfig): StytchClient {
  const authorization = `Basic ${Buffer.from(`${projectId}:${secret}`).toString('base64')}`;

  async function get(path: string): Promise<Record<string, unknown> | undefined> {
    let res: Response;
    try {
      res = await fetch(`${apiUrl}${path}`, {
        headers: { authorization, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new StytchError(`Could not reach Stytch at ${apiUrl}: ${String(err)}`, { cause: err });
    }
    if (res.status === 404) return undefined;
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new StytchError(`Stytch answered GET ${path} with HTTP ${res.status}: ${body}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  return {
    async getMember(organizationId, memberId) {
      const query = new URLSearchParams({ member_id: memberId });
      const body = await get(
        `/v1/b2b/organizations/${encodeURIComponent(organizationId)}/member?${query}`,
      );
      if (body === undefined) return undefined;
      return { member: member(body['member']), organization: organization(body['organization']) };
    },
    async getOrganization(organizationId) {
      const body = await get(`/v1/b2b/organizations/${encodeURIComponent(organizationId)}`);
      return body === undefined ? undefined : organization(body['organization']);
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: Record<string, unknown>, field: string, what: string): string {
  const found = value[field];
  if (typeof found !== 'string') throw new StytchError(`Stytch sent ${what} without ${field}`);
  return found;
}

function organization(value: unknown): StytchOrganization {
  if (!isRecord(value)) throw new StytchError('Stytch sent no organization');
  return {
    organization_id: text(value, 'organization_id', 'an organization'),
    organization_name: text(value, 'organization_name', 'an organization'),
  };
}

function member(value: unknown): StytchMember {
  if (!isRecord(value)) throw new StytchError('Stytch sent no member');
  const roles = value['roles'];
  if (!Array.isArray(roles) || !roles.every((r) => isRecord(r) && typeof r['role_id'] === 'string'))
    throw new StytchError('Stytch sent a member without a list of roles');
  return {
    member_id: text(value, 'member_id', 'a member'),
    organization_id: text(value, 'organization_id', 'a member'),
    email_address: text(value, 'email_address', 'a member'),
    name: typeof value['name'] === 'string' ? value['name'] : '',
    status: typeof value['status'] === 'string' ? value['status'] : '',
    roles: roles.map((r: { role_id: string }) => ({ role_id: r.role_id })),
  };
}
