import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ACME, MEMBERS } from '#mock/seed';
import { createDashboardApp, createWebhookApp } from '#src/app';
import { DeliveryLog } from '#src/deliveries';
import { StytchError } from '#src/stytch';
import { fakePermit } from '#test/fake-permit';
import { event, fakeStytch, signed, WEBHOOK_SECRET } from '#test/helpers';

const [alice, bob] = MEMBERS as [(typeof MEMBERS)[0], (typeof MEMBERS)[0]];

function setup() {
  const { permit, state } = fakePermit();
  const stytch = fakeStytch();
  const deps = {
    permit,
    stytch: stytch.client,
    webhookSecret: WEBHOOK_SECRET,
    deliveries: new DeliveryLog(),
  };
  return {
    deps,
    state,
    stytch,
    webhooks: createWebhookApp(deps),
    dashboard: createDashboardApp(deps),
  };
}

function deliver(app: ReturnType<typeof createWebhookApp>, body: unknown, headers?: object) {
  const delivery = signed(body);
  return request(app)
    .post('/webhooks/stytch')
    .set({ ...delivery.headers, ...headers })
    .send(delivery.raw);
}

const memberCreated = (m: (typeof MEMBERS)[0]) =>
  event('member', 'CREATE', m.member_id, { details: { organization_id: m.organization_id } });

describe('POST /webhooks/stytch', () => {
  it('syncs a signed member event and logs the delivery', async () => {
    const { webhooks, deps, state } = setup();
    const res = await deliver(webhooks, memberCreated(alice));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toMatch(/^created user alice@acme.example/);
    expect(state.rolesOf(alice.member_id, ACME)).toContain('stytch_admin');
    expect(deps.deliveries.list()).toMatchObject([
      { type: 'direct.member.create', subject: alice.member_id, ok: true },
    ]);
  });

  it('refuses an unsigned delivery with 401, and logs none of its content', async () => {
    const { webhooks, deps, state } = setup();
    const res = await deliver(webhooks, memberCreated(alice), { 'svix-signature': 'v1,AAAA' });
    expect(res.status).toBe(401);
    expect(state.users.size).toBe(0);
    expect(deps.deliveries.list()).toMatchObject([{ type: 'unsigned', subject: '', ok: false }]);
  });

  it('answers a signed body that is not a Stytch event with 400', async () => {
    const { webhooks, deps } = setup();
    const res = await deliver(webhooks, { hello: 'world' });
    expect(res.status).toBe(400);
    expect(deps.deliveries.list()[0]).toMatchObject({ type: 'unreadable', ok: false });
  });

  it('answers 502 when Permit fails, so Stytch retries the delivery', async () => {
    const { webhooks, deps } = setup();
    deps.permit.api.users.sync.mockRejectedValueOnce(new Error('Permit is down'));
    const res = await deliver(webhooks, memberCreated(bob));
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/sync user .*: Permit is down/);
  });

  it('answers 502 when Stytch fails', async () => {
    const { webhooks, stytch } = setup();
    stytch.client.getMember = async () => {
      throw new StytchError('Stytch answered HTTP 500');
    };
    expect((await deliver(webhooks, memberCreated(bob))).status).toBe(502);
  });

  it('answers 200 to an event it ignores, so Stytch does not retry it', async () => {
    const { webhooks } = setup();
    const res = await deliver(webhooks, { ...memberCreated(bob), object_type: 'scim_group' });
    expect(res.status).toBe(200);
    expect(res.body.outcome).toMatch(/^ignored/);
  });

  it('does not serve the dashboard', async () => {
    const { webhooks } = setup();
    expect((await request(webhooks).get('/api/members')).status).toBe(404);
    expect((await request(webhooks).get('/')).status).toBe(404);
    expect((await request(webhooks).get('/healthy')).body).toEqual({ status: 'ok' });
  });
});

describe('the dashboard', () => {
  it("lists each synced member with the PDP's answers in its tenant", async () => {
    const { webhooks, dashboard } = setup();
    for (const m of MEMBERS) await deliver(webhooks, memberCreated(m));
    const res = await request(dashboard).get('/api/members');
    expect(res.status).toBe(200);
    const byEmail = Object.fromEntries(
      res.body.members.map((m: { email: string; decisions: object }) => [m.email, m.decisions]),
    );
    expect(byEmail).toEqual({
      'alice@acme.example': { read: true, edit: true, delete: true },
      'bob@acme.example': { read: true, edit: false, delete: false },
      'carol@acme.example': { read: true, edit: true, delete: false },
      'dave@globex.example': { read: true, edit: true, delete: true },
    });
    expect(res.body.members.map((m: { tenantName: string }) => m.tenantName)).toEqual([
      'Acme Inc',
      'Acme Inc',
      'Acme Inc',
      'Globex',
    ]);
  });

  it('serves the page and the deliveries, but no webhook endpoint', async () => {
    const { dashboard } = setup();
    const page = await request(dashboard).get('/');
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toContain("default-src 'self'");
    expect((await request(dashboard).get('/api/deliveries')).body).toEqual([]);
    expect((await request(dashboard).post('/webhooks/stytch')).status).toBe(404);
  });

  it('answers 502 when the PDP fails', async () => {
    const { webhooks, dashboard, deps } = setup();
    await deliver(webhooks, memberCreated(bob));
    deps.permit.bulkCheck.mockRejectedValueOnce(new Error('PDP unreachable'));
    const res = await request(dashboard).get('/api/members');
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/PDP unreachable/);
  });
});
