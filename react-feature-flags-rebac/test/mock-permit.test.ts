import type { AddressInfo } from 'node:net';
import { Permit } from 'permitio';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockPermit } from '#e2e/mock-permit';

let baseUrl: string;
let close: () => Promise<void>;

beforeEach(async () => {
  const server = createMockPermit();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});

afterEach(() => close());

/** The real SDK client, pointed at the mock for both the PDP and the API. */
const client = () =>
  new Permit({
    token: 'mock',
    pdp: baseUrl,
    apiUrl: baseUrl,
    throwOnError: true,
    log: { level: 'silent' },
  });

describe('the mock Permit', () => {
  it('answers the SDK checks from the policy', async () => {
    const permit = client();
    expect(await permit.check('emma@example.com', 'read', 'Document:salary_report')).toBe(true);
    expect(await permit.check('emma@example.com', 'edit', 'Document:salary_report')).toBe(false);
    expect(
      await permit.bulkCheck([
        { user: 'lisa@example.com', action: 'edit', resource: 'Document:budget_report' },
        { user: 'lisa@example.com', action: 'list-documents', resource: 'Category:hr' },
      ]),
    ).toEqual([true, false]);
  });

  it('counts the facts the SDK writes', async () => {
    const permit = client();
    await permit.api.relationshipTuples.create({
      subject: 'Category:hr',
      relation: 'parent',
      object: 'Document:new_doc',
      tenant: 'default',
    });
    expect(await permit.check('emma@example.com', 'read', 'Document:new_doc')).toBe(true);

    await permit.api.roleAssignments.assign({
      user: 'john@example.com',
      role: 'Editor',
      tenant: 'default',
      resource_instance: 'Category:hr',
    });
    expect(await permit.check('john@example.com', 'edit', 'Document:salary_report')).toBe(true);
  });

  it('answers 401 without a token and 404 to anything else, loudly', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await fetch(`${baseUrl}/allowed`, { method: 'POST' })).status).toBe(401);
    const other = await fetch(`${baseUrl}/v2/schema/x/y/resources`, {
      headers: { authorization: 'Bearer x' },
    });
    expect(other.status).toBe(404);
  });

  it('answers 422 to a check without a user', async () => {
    const response = await fetch(`${baseUrl}/allowed`, {
      method: 'POST',
      headers: { authorization: 'Bearer x', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'read', resource: { type: 'Document' } }),
    });
    expect(response.status).toBe(422);
  });
});
