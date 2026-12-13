import { randomUUID } from 'node:crypto';
import express, { type Express, type Request } from 'express';
import { Webhook } from 'standardwebhooks';
import type { MockStytchConfig } from '#src/config';
import { MEMBERS, ORGANIZATIONS, type SeedMember, type SeedOrganization } from '#mock/seed';

/**
 * A stand-in for Stytch, so the example runs without a Stytch account. It holds organizations and
 * members in memory and does the two things the app needs from Stytch:
 *
 * - answers the two B2B API calls the sync makes (get a member, get an organization), checking the
 *   project ID and secret the way Stytch does (HTTP Basic);
 * - sends webhook events signed the way Stytch's sender, Svix, signs them.
 *
 * `/mock/*` routes change the members and send the matching events, as Stytch's dashboard would.
 * They have no authentication: publish the mock's port on localhost only.
 */

type Action = 'CREATE' | 'UPDATE' | 'DELETE';

export interface SentEvent {
  type: string;
  id: string;
  status: number;
}

export interface MockStytch {
  app: Express;
  /** Sends a create event for every organization, then for every member. */
  replay(): Promise<SentEvent[]>;
}

const memberJson = (m: SeedMember) => ({
  member_id: m.member_id,
  organization_id: m.organization_id,
  email_address: m.email_address,
  name: m.name,
  status: 'active',
  roles: m.roles.map((role_id) => ({
    role_id,
    sources: [{ type: 'direct_assignment', details: {} }],
  })),
});

function notFound(type: string, message: string) {
  return {
    status_code: 404,
    request_id: `request-id-test-${randomUUID()}`,
    error_type: type,
    error_message: message,
  };
}

export function createMockStytch(config: MockStytchConfig): MockStytch {
  const organizations = new Map(ORGANIZATIONS.map((o) => [o.organization_id, { ...o }]));
  const members = new Map(MEMBERS.map((m) => [m.member_id, { ...m, roles: [...m.roles] }]));
  const signer = new Webhook(config.webhookSecret);
  const credentials = Buffer.from(`${config.projectId}:${config.secret}`).toString('base64');
  const expectedAuth = `Basic ${credentials}`;

  /** Signs one event and posts it to the app's webhook URL, as Svix would. */
  async function send(
    objectType: 'member' | 'organization',
    action: Action,
    id: string,
    extra: Record<string, unknown>,
  ): Promise<SentEvent> {
    const body = JSON.stringify({
      project_id: config.projectId,
      event_id: `event-test-${randomUUID()}`,
      action,
      object_type: objectType,
      source: 'DIRECT',
      id,
      timestamp: new Date().toISOString(),
      vertical: 'B2B',
      ...extra,
    });
    const msgId = `msg_${randomUUID()}`;
    const now = new Date();
    const res = await fetch(config.webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'svix-id': msgId,
        'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
        'svix-signature': signer.sign(msgId, now, body),
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const type = `direct.${objectType}.${action.toLowerCase()}`;
    console.log(`mock-stytch: sent ${type} ${id}: HTTP ${res.status}`);
    return { type, id, status: res.status };
  }

  const sendOrganization = (action: Action, o: SeedOrganization) =>
    send('organization', action, o.organization_id, action === 'DELETE' ? {} : { organization: o });
  const sendMember = (action: Action, m: SeedMember) =>
    send('member', action, m.member_id, {
      details: { organization_id: m.organization_id },
      ...(action === 'DELETE' ? {} : { member: memberJson(m) }),
    });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  app.get('/healthy', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Stytch's API: every call needs the project ID and secret.
  const stytchApi = express.Router();
  stytchApi.use((req, res, next) => {
    if (req.headers.authorization !== expectedAuth) {
      res.status(401).json({ status_code: 401, error_type: 'unauthorized_credentials' });
      return;
    }
    next();
  });
  stytchApi.get('/b2b/organizations/:organizationId/member', (req, res) => {
    const member = members.get(String(req.query['member_id'] ?? ''));
    const organization = organizations.get(req.params.organizationId);
    if (
      member === undefined ||
      organization === undefined ||
      member.organization_id !== organization.organization_id
    ) {
      res.status(404).json(notFound('member_not_found', 'Member could not be found.'));
      return;
    }
    res.json({
      status_code: 200,
      request_id: `request-id-test-${randomUUID()}`,
      member_id: member.member_id,
      member: memberJson(member),
      organization,
    });
  });
  stytchApi.get('/b2b/organizations/:organizationId', (req, res) => {
    const organization = organizations.get(req.params.organizationId);
    if (organization === undefined) {
      res.status(404).json(notFound('organization_not_found', 'Organization could not be found.'));
      return;
    }
    res.json({ status_code: 200, request_id: `request-id-test-${randomUUID()}`, organization });
  });
  app.use('/v1', stytchApi);

  // The mock's own controls, standing in for changes made in Stytch's dashboard.
  app.get('/mock/state', (_req, res) => {
    res.json({ organizations: [...organizations.values()], members: [...members.values()] });
  });

  app.post('/mock/replay', async (_req, res) => {
    res.json(await replay());
  });

  // Creates or updates a member: { organization_id, email_address, name, roles }.
  app.put('/mock/members/:memberId', async (req: Request<{ memberId: string }>, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const given = (field: string) =>
      typeof body[field] === 'string' ? (body[field] as string) : undefined;
    const existing = members.get(req.params.memberId);
    const organizationId = given('organization_id') ?? existing?.organization_id ?? '';
    if (!organizations.has(organizationId)) {
      res.status(400).json({ error: 'Send the organization_id of an existing organization' });
      return;
    }
    const roles = Array.isArray(body['roles'])
      ? body['roles'].filter((r): r is string => typeof r === 'string')
      : (existing?.roles ?? []);
    const member: SeedMember = {
      member_id: req.params.memberId,
      organization_id: organizationId,
      email_address:
        given('email_address') ?? existing?.email_address ?? `${req.params.memberId}@example.com`,
      name: given('name') ?? existing?.name ?? '',
      // Stytch gives every member stytch_member.
      roles: roles.includes('stytch_member') ? roles : ['stytch_member', ...roles],
    };
    members.set(member.member_id, member);
    res.json(await sendMember(existing === undefined ? 'CREATE' : 'UPDATE', member));
  });

  app.delete('/mock/members/:memberId', async (req, res) => {
    const member = members.get(req.params.memberId);
    if (member === undefined) {
      res.status(404).json({ error: 'No such member' });
      return;
    }
    members.delete(member.member_id);
    res.json(await sendMember('DELETE', member));
  });

  async function replay(): Promise<SentEvent[]> {
    const sent: SentEvent[] = [];
    for (const o of organizations.values()) sent.push(await sendOrganization('CREATE', o));
    for (const m of members.values()) sent.push(await sendMember('CREATE', m));
    return sent;
  }

  return { app, replay };
}
