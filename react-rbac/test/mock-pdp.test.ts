import type { AddressInfo } from 'node:net';
import { Permit } from 'permitio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '#app/data/users';
import { TENANT } from '#app/permissions';
import { createMockPdp } from '#e2e/mock-pdp';
import { PDP_DECISIONS } from '#e2e/pdp-decisions';
import { POLICY_ROLES } from '#setup/policy';

describe("the browser tests' PDP decisions", () => {
  it('give each demo user exactly the permissions of their role in setup/policy.ts', () => {
    const expected = Object.fromEntries(
      users.map(({ id, role }) => [id, POLICY_ROLES.find((r) => r.key === role)?.permissions]),
    );
    expect(PDP_DECISIONS).toEqual(expected);
  });
});

// Through the real permitio client, so the mock speaks the protocol the permission service uses.
describe('the mock PDP', () => {
  const server = createMockPdp();
  let url: string;
  let permit: Permit;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    permit = new Permit({ token: 'mock-pdp', pdp: url, log: { level: 'silent' } });
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('answers permit.check() from the table', async () => {
    const projects = { type: 'projects', tenant: TENANT };
    expect(await permit.check('jane.doe@taskflow.com', 'update', projects)).toBe(true);
    expect(await permit.check('jane.doe@taskflow.com', 'delete', projects)).toBe(false);
    expect(await permit.check('nobody', 'read', projects)).toBe(false);
  });

  it('answers permit.bulkCheck() in the order asked', async () => {
    const tasks = { type: 'tasks', tenant: TENANT };
    const decisions = await permit.bulkCheck([
      { user: 'jamie.chen@taskflow.com', action: 'create', resource: tasks },
      { user: 'taylor.wong@taskflow.com', action: 'create', resource: tasks },
      { user: 'taylor.wong@taskflow.com', action: 'read', resource: tasks },
    ]);
    expect(decisions).toEqual([true, false, true]);
  });

  it('denies a role outside the tenant it was assigned in', async () => {
    const elsewhere = { type: 'projects', tenant: 'other' };
    expect(await permit.check('alex.smith@taskflow.com', 'read', elsewhere)).toBe(false);
  });

  it('answers 404 to an endpoint it does not stand in for', async () => {
    const response = await fetch(`${url}/user-permissions`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(404);
  });

  it('answers 401 without a Bearer token, and 422 to a body that is not a check', async () => {
    const unsigned = await fetch(`${url}/allowed`, { method: 'POST', body: '{}' });
    expect(unsigned.status).toBe(401);
    const malformed = await fetch(`${url}/allowed/bulk`, {
      method: 'POST',
      headers: { authorization: 'Bearer mock-pdp' },
      body: JSON.stringify([{ action: 'read' }]),
    });
    expect(malformed.status).toBe(422);
  });

  it('answers 400 to a body that is not JSON', async () => {
    const response = await fetch(`${url}/allowed`, {
      method: 'POST',
      headers: { authorization: 'Bearer mock-pdp' },
      body: '{',
    });
    expect(response.status).toBe(400);
  });
});
