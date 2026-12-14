import { PermitError as AccessDenied } from '@permitio/permit-prisma';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL } from '#e2e/fixture';
import { PermitModel } from '#e2e/permit-model';
import { type StandInPdp, startStandInPdp } from '#e2e/stand-in-pdp';
import { createApp, type DealView, USER_HEADER } from '#src/app';
import { createAuthorizedDatabase, createDatabase } from '#src/db';
import { writeRows } from '#src/write-rows';

// The app with the real permit-prisma extension, over a real Postgres with the demo rows, asking
// the stand-in PDP, which evaluates the example's policy.

const database = createDatabase(TEST_DATABASE_URL);
let pdp: StandInPdp;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  await writeRows(database, () => {});
  pdp = await startStandInPdp(new PermitModel());
  app = createApp(
    createAuthorizedDatabase(database, { apiKey: 'test', apiUrl: pdp.url, pdpUrl: pdp.url }),
  );
});

afterEach(() => {
  pdp.failing.clear();
});

afterAll(async () => {
  await pdp.close();
  await database.$disconnect();
});

/** Each deal as `id price discount`, `-` for a masked field. */
function rows(deals: DealView[]): string[] {
  return deals.map((d) => `${d.id} ${d.price ?? '-'} ${d.discount ?? '-'}`);
}

function deals(user: string) {
  return request(app).get('/api/deals').set(USER_HEADER, user);
}

function deal(user: string, id: string) {
  return request(app).get(`/api/deals/${id}`).set(USER_HEADER, user);
}

describe('GET /api/deals: data filtering and field masking', () => {
  it.each([
    [
      'analyst@example.com',
      [
        'alder-annual 210000 18',
        'alder-spring 48000 12',
        'birch-fleet 75000 8',
        'cedar-clinics 132000 15',
        'dune-holiday 56000 22',
      ],
    ],
    // Rep in EMEA sees both EMEA accounts' deals; manager of Alder sees Alder's prices only.
    ['manager@example.com', ['alder-annual 210000 18', 'alder-spring 48000 12', 'birch-fleet - -']],
    ['rep@example.com', ['cedar-clinics - -', 'dune-holiday - -']],
    ['guest@example.com', []],
  ])('as %s', async (user, expected) => {
    const res = await deals(user);
    expect(res.status).toBe(200);
    expect(rows(res.body.deals)).toEqual(expected);
  });

  it('answers a masked field as null and keeps the rest of the deal', async () => {
    const res = await deals('rep@example.com');
    expect(res.body.deals[0]).toEqual({
      id: 'cedar-clinics',
      name: 'Clinic rollout',
      period: '2027 H1',
      price: null,
      discount: null,
      account: 'Cedar Health',
      region: 'Americas',
    });
  });

  it('refuses a request without a demo user, or with another user', async () => {
    expect((await request(app).get('/api/deals')).status).toBe(400);
    expect((await deals('someone@example.com')).status).toBe(400);
  });
});

describe('GET /api/deals/:id: checked, then masked', () => {
  it('answers a deal the user may read, masked where it may not read the price', async () => {
    const own = await deal('manager@example.com', 'alder-spring');
    expect(own.status).toBe(200);
    expect(own.body.deal).toMatchObject({ price: 48000, discount: 12 });
    const other = await deal('manager@example.com', 'birch-fleet');
    expect(other.status).toBe(200);
    expect(other.body.deal).toMatchObject({ name: 'Fleet tracking', price: null, discount: null });
  });

  it('refuses a deal the user may not read (403)', async () => {
    const res = await deal('manager@example.com', 'cedar-clinics');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/not allowed to perform read/);
  });

  it('refuses a deal that does not exist (403), since no one may read it', async () => {
    const res = await deal('analyst@example.com', 'no-such-deal');
    expect(res.status).toBe(403);
  });
});

describe('when the database fails', () => {
  it('answers 500 without the error details', async () => {
    const unreachable = createDatabase('postgresql://postgres:postgres@127.0.0.1:1/deals');
    const broken = createApp(
      createAuthorizedDatabase(unreachable, { apiKey: 'test', apiUrl: pdp.url, pdpUrl: pdp.url }),
    );
    const res = await request(broken).get('/api/deals').set(USER_HEADER, 'analyst@example.com');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal error' });
    await unreachable.$disconnect();
  });
});

describe('aggregates over a masked field', () => {
  it('refuses a sum of prices, since no one holds read_price on every deal', async () => {
    const authorized = createAuthorizedDatabase(database, {
      apiKey: 'test',
      apiUrl: pdp.url,
      pdpUrl: pdp.url,
    });
    await expect(
      authorized.$forUser('analyst@example.com').deal.aggregate({ _sum: { price: true } }),
    ).rejects.toThrow(AccessDenied);
  });
});

describe('when the PDP fails, the app fails closed', () => {
  it('masks every price and discount when the permission lookup fails', async () => {
    pdp.failing.add('user-permissions');
    const res = await deal('analyst@example.com', 'alder-spring');
    expect(res.status).toBe(200);
    expect(res.body.deal).toMatchObject({ name: 'Spring restock', price: null, discount: null });
  });

  it('answers no deals when it cannot look up which deals the user may read', async () => {
    pdp.failing.add('user-permissions');
    const res = await deals('analyst@example.com');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deals: [] });
  });

  it('refuses a single deal (403) when the check fails', async () => {
    pdp.failing.add('allowed');
    const res = await deal('analyst@example.com', 'alder-spring');
    expect(res.status).toBe(403);
  });
});

describe('the other routes', () => {
  it('lists the demo users', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(200);
    expect(res.body.users.map((u: { key: string }) => u.key)).toEqual([
      'analyst@example.com',
      'manager@example.com',
      'rep@example.com',
      'guest@example.com',
    ]);
  });

  it('answers health and 404 for an unknown API route', async () => {
    expect((await request(app).get('/api/health')).body).toEqual({ status: 'ok' });
    expect((await request(app).get('/api/nothing')).status).toBe(404);
  });

  it('serves the page with a content security policy', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });
});
