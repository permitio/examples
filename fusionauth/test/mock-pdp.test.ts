import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMockPdp, decide, loadDecisions } from '#e2e/mock-pdp';
import { CARD, roleForEmail, roles, TENANT } from '#src/policy';

const decisions = loadDecisions();
const [friendId, strangerId] = Object.keys(decisions.users);

const kickstart = JSON.parse(
  readFileSync(new URL('../kickstart/kickstart.json', import.meta.url), 'utf8'),
) as {
  variables: Record<string, string>;
  requests: { url: string; body: { user?: { email: string } } }[];
};
/** Kickstart's demo users, by user ID: `/api/user/registration/#{friendUserId}` and the like. */
const kickstartUsers = new Map(
  kickstart.requests
    .filter((r) => r.url.startsWith('/api/user/registration/'))
    .map((r) => {
      const variable = /#\{(\w+)\}$/.exec(r.url)?.[1] ?? '';
      return [kickstart.variables[variable], r.body.user?.email];
    }),
);

const check = (user: string | undefined, action: string, tenant: string = TENANT) => ({
  user: { key: user },
  action,
  resource: { type: CARD, tenant },
});

describe('the mock PDP fixture', () => {
  it("lists Kickstart's demo users, with what their role allows in src/policy.ts", () => {
    expect(decisions.tenant).toBe(TENANT);
    expect(Object.keys(decisions.users).toSorted()).toEqual([...kickstartUsers.keys()].toSorted());
    for (const [id, { email, allowed }] of Object.entries(decisions.users)) {
      expect(kickstartUsers.get(id)).toBe(email);
      const role = roles.find((r) => r.key === roleForEmail(email));
      expect(allowed.toSorted()).toEqual([...(role?.permissions ?? [])].toSorted());
    }
  });
});

describe('decide', () => {
  it('allows what the fixture lists for the user', () => {
    expect(decide(decisions, check(friendId, 'view-gpg-key'))).toBe(true);
    expect(decide(decisions, check(strangerId, 'view-personal-info'))).toBe(true);
  });

  it('denies what the fixture leaves out, an unknown user and another tenant', () => {
    expect(decide(decisions, check(strangerId, 'view-gpg-key'))).toBe(false);
    expect(decide(decisions, check('someone-else', 'view-personal-info'))).toBe(false);
    expect(decide(decisions, check('__proto__', 'view-personal-info'))).toBe(false);
    expect(decide(decisions, check(friendId, 'view-gpg-key', 'default'))).toBe(false);
    expect(decide(decisions, {})).toBe(false);
  });
});

describe('the mock PDP server', () => {
  const server = createMockPdp(decisions);
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const post = (body: string) =>
    fetch(`${base}/allowed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

  it('answers /allowed in the shape permit.check() reads', async () => {
    const allowed = await post(JSON.stringify(check(friendId, 'view-gpg-key')));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ allow: true });
    const denied = await post(JSON.stringify(check(strangerId, 'view-gpg-key')));
    expect(await denied.json()).toEqual({ allow: false });
  });

  it('answers the health check, and 400 or 404 for anything else', async () => {
    expect((await fetch(`${base}/healthy`)).status).toBe(200);
    expect((await post('not json')).status).toBe(400);
    expect((await fetch(`${base}/v2/facts/users`, { method: 'POST' })).status).toBe(404);
  });
});
