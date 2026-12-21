import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ACME, GLOBEX, MEMBERS } from '#mock/seed';
import { createMockStytch } from '#mock/stytch';
import { createStytchClient, StytchError } from '#src/stytch';
import { parseEvent, verifySignature } from '#src/webhook';
import { WEBHOOK_SECRET } from '#test/helpers';

const PROJECT = 'project-test-00000000-0000-0000-0000-000000000000';
const servers: Server[] = [];

async function listen(server: Server): Promise<string> {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

/** The mock Stytch, and a receiver that verifies and collects the webhooks it sends. */
async function start() {
  const received: { type: string; id: string }[] = [];
  const receiver = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    const event = parseEvent(
      verifySignature(WEBHOOK_SECRET, raw, req.headers as Record<string, string>),
    );
    received.push({ type: event.type, id: event.id });
    res.end('{}');
  });
  const webhookUrl = `${await listen(receiver)}/webhooks/stytch`;
  const mock = createMockStytch({
    port: 0,
    projectId: PROJECT,
    secret: 'mock-secret',
    webhookSecret: WEBHOOK_SECRET,
    webhookUrl,
  });
  const apiUrl = await listen(createServer(mock.app));
  return { mock, apiUrl, received };
}

describe('createStytchClient against the mock Stytch', () => {
  it('gets a member with its organization, and an organization', async () => {
    const { apiUrl } = await start();
    const stytch = createStytchClient({
      projectId: PROJECT,
      secret: 'mock-secret',
      apiUrl,
      webhookSecret: WEBHOOK_SECRET,
    });
    const alice = MEMBERS[0]!;
    const found = await stytch.getMember(ACME, alice.member_id);
    expect(found?.member).toMatchObject({
      member_id: alice.member_id,
      email_address: 'alice@acme.example',
      roles: [{ role_id: 'stytch_member' }, { role_id: 'stytch_admin' }],
    });
    expect(found?.organization).toEqual({ organization_id: ACME, organization_name: 'Acme Inc' });
    expect(await stytch.getOrganization(GLOBEX)).toEqual({
      organization_id: GLOBEX,
      organization_name: 'Globex',
    });
  });

  it('returns undefined for a member or organization Stytch does not have', async () => {
    const { apiUrl } = await start();
    const stytch = createStytchClient({
      projectId: PROJECT,
      secret: 'mock-secret',
      apiUrl,
      webhookSecret: WEBHOOK_SECRET,
    });
    expect(await stytch.getMember(ACME, 'member-test-missing')).toBeUndefined();
    expect(await stytch.getMember(GLOBEX, MEMBERS[0]!.member_id)).toBeUndefined();
    expect(await stytch.getOrganization('organization-test-missing')).toBeUndefined();
  });

  it('throws a StytchError for a wrong secret and for an unreachable Stytch', async () => {
    const { apiUrl } = await start();
    const config = { projectId: PROJECT, secret: 'wrong', apiUrl, webhookSecret: WEBHOOK_SECRET };
    await expect(createStytchClient(config).getOrganization(ACME)).rejects.toThrow(/HTTP 401/);
    const closed = { ...config, apiUrl: 'http://127.0.0.1:9' };
    await expect(createStytchClient(closed).getOrganization(ACME)).rejects.toBeInstanceOf(
      StytchError,
    );
  });
});

describe("the mock Stytch's webhooks", () => {
  it('replays the seed as signed create events, organizations first', async () => {
    const { mock, received } = await start();
    const sent = await mock.replay();
    expect(sent.every((e) => e.status === 200)).toBe(true);
    expect(received.map((e) => e.type)).toEqual([
      'direct.organization.create',
      'direct.organization.create',
      ...MEMBERS.map(() => 'direct.member.create'),
    ]);
  });

  it('sends an update when a member changes, and a delete when it goes', async () => {
    const { apiUrl, received } = await start();
    const bob = MEMBERS[1]!;
    const put = await fetch(`${apiUrl}/mock/members/${bob.member_id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roles: ['editor'] }),
    });
    expect(await put.json()).toMatchObject({ type: 'direct.member.update', status: 200 });
    const state = await (await fetch(`${apiUrl}/mock/state`)).json();
    expect(state.members[1].roles).toEqual(['stytch_member', 'editor']);
    await fetch(`${apiUrl}/mock/members/${bob.member_id}`, { method: 'DELETE' });
    expect(received).toEqual([
      { type: 'direct.member.update', id: bob.member_id },
      { type: 'direct.member.delete', id: bob.member_id },
    ]);
  });

  it('refuses a member in an organization it does not have', async () => {
    const { apiUrl, received } = await start();
    const res = await fetch(`${apiUrl}/mock/members/member-test-new`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organization_id: 'organization-test-missing' }),
    });
    expect(res.status).toBe(400);
    expect(received).toEqual([]);
  });
});
