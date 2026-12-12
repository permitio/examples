import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '#src/app';
import { DEMO_COMPANIES, DEMO_PASSWORD, DEMO_TICKETS, DEMO_USERS } from '#src/demo-data';
import { generateToken } from '#src/middleware/auth';
import Company from '#src/models/Company';
import Membership from '#src/models/Membership';
import Ticket from '#src/models/Ticket';
import User from '#src/models/User';
import { type DemoApi, writeDemoData } from '#src/write-demo-data';
import { fake } from '#test/fake-permit';
import { useTestDatabase } from '#test/mongo';

vi.mock('#src/lib/permit', async () => ({
  default: (await import('#test/fake-permit')).fake.permit,
}));

useTestDatabase('api');

const app = createApp();
const [sara, mark, lisa, john, , david] = DEMO_USERS;
const [companyA, companyB] = DEMO_COMPANIES;
const [t101, t102, t201] = DEMO_TICKETS;
if (!sara || !mark || !lisa || !john || !david || !companyA || !companyB || !t101 || !t102 || !t201)
  throw new Error('The demo data changed: update the tests');

const auth = async (user: { id: string }) => `Bearer ${await generateToken(user.id)}`;

beforeEach(async () => {
  fake.reset();
  await writeDemoData(fake.permit.api as unknown as DemoApi, () => undefined);
  vi.clearAllMocks();
});

async function ticketIds(user: { id: string }, filter?: string) {
  const res = await request(app)
    .get(filter === undefined ? '/api/tickets' : `/api/tickets?filter=${filter}`)
    .set('Authorization', await auth(user));
  expect(res.status).toBe(200);
  return (res.body as { id: string }[]).map((t) => t.id).toSorted();
}

describe('authentication', () => {
  it('registers a user, syncs it to Permit with viewer in default, and signs it in', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ username: 'New Person', email: 'New@Example.com', password: 'long-enough' });
    expect(res.status).toBe(201);
    const { user, token } = res.body as { user: { id: string; email: string }; token: string };
    expect(user.email).toBe('new@example.com');
    expect(fake.model.users.get(user.id)).toMatchObject({
      email: 'new@example.com',
      first_name: 'New',
      last_name: 'Person',
    });
    expect(fake.model.assignmentsOf(user.id)).toEqual([
      { user: user.id, role: 'viewer', tenant: 'default' },
    ]);
    const me = await request(app).get('/api/companies').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual([]);
  });

  it('does not keep a user that Permit refused', async () => {
    fake.permit.api.users.sync.mockRejectedValueOnce(new Error('Permit is down'));
    const res = await request(app)
      .post('/api/auth/register')
      .send({ username: 'Unlucky', email: 'unlucky@example.com', password: 'long-enough' });
    expect(res.status).toBe(502);
    expect(await User.exists({ email: 'unlucky@example.com' })).toBeNull();
  });

  it.each([
    [{ username: 'ab', email: 'x@example.com', password: 'long-enough' }, 'username'],
    [{ username: 'Someone', email: 'not-an-email', password: 'long-enough' }, 'email'],
    [{ username: 'Someone', email: 'x@example.com', password: 'short' }, 'password'],
    [{ username: 'Someone', email: { $ne: null }, password: 'long-enough' }, 'email'],
  ])('refuses a sign-up with a bad %j', async (body, field) => {
    const res = await request(app).post('/api/auth/register').send(body);
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toContain(field);
  });

  it('refuses a second user with the same email', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ username: 'Other Sara', email: sara.email, password: 'long-enough' });
    expect(res.status).toBe(409);
  });

  it('signs a demo user in with the demo password, and nobody with a wrong one', async () => {
    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: sara.email, password: DEMO_PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ user: { id: sara.id, username: sara.username } });
    expect(JSON.stringify(ok.body)).not.toContain('password');

    for (const body of [
      { email: sara.email, password: 'wrong-password' },
      { email: 'nobody@example.com', password: DEMO_PASSWORD },
    ]) {
      const res = await request(app).post('/api/auth/login').send(body);
      expect(res.status).toBe(401);
    }
    const injection = await request(app)
      .post('/api/auth/login')
      .send({ email: { $gt: '' }, password: DEMO_PASSWORD });
    expect(injection.status).toBe(400);
  });

  it.each([
    ['no header', undefined],
    ['a forged token', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl'],
    ['a user that does not exist', 'user-gone'],
  ])('answers 401 with %s', async (_name, header) => {
    const value = header === 'user-gone' ? await auth({ id: '0000000000000000000000ff' }) : header;
    const req = request(app).get('/api/tickets');
    const res = await (value === undefined ? req : req.set('Authorization', value));
    expect(res.status).toBe(401);
  });
});

describe('companies', () => {
  it("lists the user's companies with its roles from the PDP", async () => {
    const res = await request(app)
      .get('/api/companies')
      .set('Authorization', await auth(sara));
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      expect.objectContaining({ id: companyA.id, name: 'Company A', roles: ['viewer', 'admin'] }),
    ]);
    const lisaRes = await request(app)
      .get('/api/companies')
      .set('Authorization', await auth(lisa));
    expect(lisaRes.body).toEqual([
      expect.objectContaining({ id: companyA.id, roles: ['customer'] }),
    ]);
  });

  it('creates a company: a tenant in Permit where the creator is viewer and admin', async () => {
    const res = await request(app)
      .post('/api/companies')
      .set('Authorization', await auth(lisa))
      .send({ name: 'Lisa Inc' });
    expect(res.status).toBe(201);
    const { id } = (res.body as { company: { id: string } }).company;
    expect(fake.model.tenants.get(id)).toBe('Lisa Inc');
    expect(fake.model.assignmentsOf(lisa.id, id).map((a) => a.role)).toEqual(['viewer', 'admin']);
    expect(await Membership.exists({ user: lisa.id, company: id })).not.toBeNull();
  });

  it('rolls the company back when Permit refuses the admin role', async () => {
    // The first role (viewer) goes through; the second (admin) fails.
    const assignRole = fake.permit.api.users.assignRole;
    const original = assignRole.getMockImplementation();
    if (original === undefined) throw new Error('The fake has no assignRole');
    assignRole.mockImplementationOnce(original).mockRejectedValueOnce(new Error('Permit refused'));
    const res = await request(app)
      .post('/api/companies')
      .set('Authorization', await auth(lisa))
      .send({ name: 'Half Made' });
    expect(res.status).toBe(502);
    expect(await Company.exists({ name: 'Half Made' })).toBeNull();
    expect(await Membership.countDocuments({ user: lisa.id })).toBe(1);
  });

  it("lets a company's admin add a member as an agent, by email", async () => {
    const res = await request(app)
      .post('/api/companies/members')
      .set('Authorization', await auth(sara))
      .send({ companyId: companyA.id, email: david.email, role: 'agent' });
    expect(res.status).toBe(201);
    expect(fake.model.assignmentsOf(david.id, companyA.id).map((a) => a.role)).toEqual(['agent']);
    expect(await ticketIds(david)).toEqual([t101.id, t102.id, t201.id].toSorted());
  });

  it('adds a member as a customer by userId when no role is given', async () => {
    const res = await request(app)
      .post('/api/companies/members')
      .set('Authorization', await auth(john))
      .send({ companyId: companyB.id, userId: lisa.id });
    expect(res.status).toBe(201);
    expect(fake.model.assignmentsOf(lisa.id, companyB.id).map((a) => a.role)).toEqual(['customer']);
  });

  it.each([
    ['an agent', () => mark, { email: 'david@company-b.example' }, 403],
    ['the admin of another company', () => john, { email: 'david@company-b.example' }, 403],
    ['an unknown user', () => sara, { email: 'nobody@example.com' }, 404],
    ['a member already', () => sara, { userId: '000000000000000000000a03' }, 409],
    ['the admin role', () => sara, { email: 'david@company-b.example', role: 'admin' }, 400],
  ])('refuses adding %s', async (_name, who, fields, status) => {
    const res = await request(app)
      .post('/api/companies/members')
      .set('Authorization', await auth(who()))
      .send({ companyId: companyA.id, role: 'customer', ...fields });
    expect(res.status).toBe(status);
    expect(fake.model.assignmentsOf(david.id, companyA.id)).toEqual([]);
  });

  it('answers 404 for a company that does not exist', async () => {
    const res = await request(app)
      .post('/api/companies/members')
      .set('Authorization', await auth(sara))
      .send({ companyId: '0000000000000000000000ff', email: david.email });
    expect(res.status).toBe(404);
  });
});

describe('reading tickets: both filters give the same answer', () => {
  const visible = () =>
    [
      [sara, [t101.id, t102.id]],
      [mark, [t101.id, t102.id]],
      [lisa, [t101.id]],
      [john, [t201.id, DEMO_TICKETS[3]?.id ?? '']],
      [david, [t201.id]],
    ] as const;

  it.each(['query', 'bulk-check'])('filter=%s', async (filter) => {
    for (const [user, ids] of visible())
      expect(await ticketIds(user, filter), user.username).toEqual([...ids].toSorted());
  });

  it('defaults to the query filter, which asks the PDP once and never bulk-checks', async () => {
    expect(await ticketIds(lisa)).toEqual([t101.id]);
    expect(fake.permit.getUserPermissions).toHaveBeenCalledTimes(1);
    expect(fake.permit.bulkCheck).not.toHaveBeenCalled();
  });

  it('shows nothing to a user with no companies, and nothing of other tenants', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ username: 'Loner', email: 'loner@example.com', password: 'long-enough' });
    const { token } = res.body as { token: string };
    for (const filter of ['query', 'bulk-check']) {
      const list = await request(app)
        .get(`/api/tickets?filter=${filter}`)
        .set('Authorization', `Bearer ${token}`);
      expect(list.body).toEqual([]);
    }
  });

  it('answers each ticket with its company and creator', async () => {
    const res = await request(app)
      .get('/api/tickets')
      .set('Authorization', await auth(lisa));
    expect(res.body).toEqual([
      expect.objectContaining({
        id: t101.id,
        subject: t101.subject,
        status: 'open',
        company: { id: companyA.id, name: 'Company A' },
        createdBy: { id: lisa.id, username: lisa.username },
      }),
    ]);
  });

  it('refuses an unknown filter', async () => {
    const res = await request(app)
      .get('/api/tickets?filter=everything')
      .set('Authorization', await auth(sara));
    expect(res.status).toBe(400);
  });

  it('answers 502 when the PDP does not answer', async () => {
    fake.permit.getUserPermissions.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const res = await request(app)
      .get('/api/tickets')
      .set('Authorization', await auth(sara));
    expect(res.status).toBe(502);
    expect((res.body as { error: string }).error).toContain('ECONNREFUSED');
  });
});

describe('creating tickets', () => {
  it('lets a customer create a ticket in its company, which it can then read', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set('Authorization', await auth(lisa))
      .send({ subject: 'Printer on fire', description: 'Smoke.', companyId: companyA.id });
    expect(res.status).toBe(201);
    const { id } = (res.body as { ticket: { id: string } }).ticket;
    expect(fake.model.instances.get(id)).toBe(companyA.id);
    expect(fake.model.assignmentsOf(lisa.id, companyA.id)).toContainEqual({
      user: lisa.id,
      role: 'viewer',
      tenant: companyA.id,
      resource_instance: `Ticket:${id}`,
    });
    expect(await ticketIds(lisa)).toEqual([t101.id, id].toSorted());
  });

  it('refuses a ticket in a company the user is not a member of', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set('Authorization', await auth(lisa))
      .send({ subject: 'Sneaky', description: 'Cross-tenant.', companyId: companyB.id });
    expect(res.status).toBe(403);
    expect(await Ticket.exists({ subject: 'Sneaky' })).toBeNull();
  });

  it('rolls the ticket back when Permit refuses the instance', async () => {
    fake.permit.api.resourceInstances.create.mockRejectedValueOnce(new Error('Permit refused'));
    const res = await request(app)
      .post('/api/tickets')
      .set('Authorization', await auth(mark))
      .send({ subject: 'Lost', description: 'Never saved.', companyId: companyA.id });
    expect(res.status).toBe(502);
    expect(await Ticket.exists({ subject: 'Lost' })).toBeNull();
  });

  it.each([
    [{ description: 'x', companyId: '00000000000000000000c0a1' }, 'subject'],
    [{ subject: 'x', companyId: '00000000000000000000c0a1' }, 'description'],
    [{ subject: 'x', description: 'x', companyId: 'not-an-id' }, 'companyId'],
  ])('refuses %j', async (body, field) => {
    const res = await request(app)
      .post('/api/tickets')
      .set('Authorization', await auth(sara))
      .send(body);
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toContain(field);
  });
});

describe('updating and deleting tickets', () => {
  const put = async (user: { id: string }, id: string, body: object) =>
    request(app)
      .put(`/api/tickets/${id}`)
      .set('Authorization', await auth(user))
      .send(body);
  const del = async (user: { id: string }, id: string) =>
    request(app)
      .delete(`/api/tickets/${id}`)
      .set('Authorization', await auth(user));

  it('lets an agent resolve a ticket, and changes only the allowed fields', async () => {
    const res = await put(mark, t101.id, { status: 'resolved', company: companyB.id });
    expect(res.status).toBe(200);
    const ticket = await Ticket.findById(t101.id);
    expect(ticket?.status).toBe('resolved');
    expect(ticket?.company.toString()).toBe(companyA.id);
  });

  it.each([
    ['a customer, on its own ticket', () => lisa, () => t101.id],
    ['an admin, on another company’s ticket', () => john, () => t101.id],
  ])('refuses an update by %s', async (_name, who, id) => {
    const res = await put(who(), id(), { status: 'resolved' });
    expect(res.status).toBe(403);
    expect((await Ticket.findById(id()))?.status).toBe('open');
  });

  it.each([
    [{ status: 'closed' }, 400],
    [{}, 400],
  ])('refuses the update %j', async (body, status) => {
    expect((await put(sara, t101.id, body)).status).toBe(status);
  });

  it('answers 404 for a ticket that does not exist or a malformed id', async () => {
    expect((await put(sara, '0000000000000000000000ff', { status: 'open' })).status).toBe(404);
    expect((await del(sara, 'nope')).status).toBe(404);
  });

  it('lets only an admin delete, in MongoDB and in Permit', async () => {
    expect((await del(mark, t102.id)).status).toBe(403);
    expect((await del(lisa, t101.id)).status).toBe(403);
    const res = await del(sara, t102.id);
    expect(res.status).toBe(200);
    expect(await Ticket.exists({ _id: t102.id })).toBeNull();
    expect(fake.model.instances.has(t102.id)).toBe(false);
    expect((await del(sara, t102.id)).status).toBe(404);
  });

  it('keeps the ticket when Permit refuses to delete its instance', async () => {
    fake.permit.api.resourceInstances.delete.mockRejectedValueOnce(new Error('Permit refused'));
    expect((await del(sara, t102.id)).status).toBe(502);
    expect(await Ticket.exists({ _id: t102.id })).not.toBeNull();
  });
});

describe('the API', () => {
  it('answers 404 as JSON for an unknown route, and 400 for a body that is not JSON', async () => {
    expect((await request(app).get('/api/nothing')).status).toBe(404);
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{not json');
    expect(res.status).toBe(400);
  });
});
