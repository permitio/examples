import { Permit } from 'permit-fe-sdk';
import { describe, expect, it, vi } from 'vitest';
import { uiChecks } from '@/lib/permit';
import { bulkQueries } from '#server/permissions';
import { useTestServer } from '#test/server';

const server = useTestServer();

describe('bulkQueries', () => {
  it('turns `Type:key` into a resource instance in the default tenant', () => {
    expect(
      bulkQueries('emma@example.com', {
        resourcesAndActions: [
          { action: 'read', resource: 'Document:salary_report' },
          { action: 'list-documents', resource: 'Category' },
        ],
      }),
    ).toEqual([
      {
        user: 'emma@example.com',
        action: 'read',
        resource: { type: 'Document', key: 'salary_report', tenant: 'default' },
      },
      {
        user: 'emma@example.com',
        action: 'list-documents',
        resource: { type: 'Category', tenant: 'default' },
      },
    ]);
  });

  it.each([
    [undefined, { resourcesAndActions: [{ action: 'read', resource: 'Document:x' }] }, 'user'],
    ['emma@example.com', {}, 'resourcesAndActions'],
    ['emma@example.com', { resourcesAndActions: [] }, 'resourcesAndActions'],
    ['emma@example.com', { resourcesAndActions: [{ resource: 'Document:x' }] }, 'action'],
    ['emma@example.com', { resourcesAndActions: [{ action: 'read', resource: '' }] }, 'resource'],
  ])('rejects user %j with body %j', (user, body, word) => {
    expect(() => bulkQueries(user, body)).toThrow(word);
  });

  it('rejects more than 100 checks', () => {
    const entries = Array.from({ length: 101 }, () => ({ action: 'read', resource: 'Document:x' }));
    expect(() => bulkQueries('emma@example.com', { resourcesAndActions: entries })).toThrow(
      '1 to 100',
    );
  });
});

describe('POST /api/permissions', () => {
  it('answers one decision per check, in order', async () => {
    const { status, body } = await server.request(
      'POST',
      '/api/permissions?user=emma@example.com',
      {
        body: {
          resourcesAndActions: [
            { action: 'list-documents', resource: 'Category:hr' },
            { action: 'create-document', resource: 'Category:hr' },
            { action: 'read', resource: 'Document:salary_report' },
            { action: 'edit', resource: 'Document:salary_report' },
          ],
        },
      },
    );
    expect(status).toBe(200);
    expect(body).toEqual({ permittedList: [true, false, true, false] });
  });

  it('answers 502 when the PDP cannot be reached', async () => {
    server.permit.bulkCheck.mockRejectedValue(new Error('timeout'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { status } = await server.request('POST', '/api/permissions?user=emma@example.com', {
      body: { resourcesAndActions: [{ action: 'read', resource: 'Document:salary_report' }] },
    });
    expect(status).toBe(502);
  });
});

describe('the UI Permissions SDK against /api/permissions', () => {
  /** The real UI Permissions SDK client, loading the UI's checks (client/lib/permit.ts). */
  async function loadAs(user: string, documentIds: string[] = []) {
    const permit = Permit({ loggedInUser: user, backendUrl: `${server.baseUrl}/api/permissions` });
    await permit.loadLocalStateBulk(uiChecks(documentIds));
    return permit;
  }

  it('keeps concurrent users’ flags separate', async () => {
    const [lisa, emma] = await Promise.all([
      loadAs('lisa@example.com'),
      loadAs('emma@example.com'),
    ]);
    expect(lisa.check('list-documents', 'Category:finance')).toBe(true);
    expect(emma.check('list-documents', 'Category:finance')).toBe(false);
    expect(lisa.getCaslJson()).toHaveLength(uiChecks([]).length);
    expect(emma.getCaslJson()).toHaveLength(uiChecks([]).length);
  });

  it('stores the answers for exact instances', async () => {
    const permit = await loadAs('lisa@example.com', ['budget_report', 'salary_report']);
    expect(permit.check('list-documents', 'Category:finance', {})).toBe(true);
    expect(permit.check('create-document', 'Category:finance', {})).toBe(true);
    expect(permit.check('manage-members', 'Category:finance', {})).toBe(false);
    expect(permit.check('list-documents', 'Category:hr', {})).toBe(false);
    expect(permit.check('edit', 'Document:budget_report', {})).toBe(true);
    expect(permit.check('read', 'Document:salary_report', {})).toBe(false);
  });

  it('turns the answers into CASL rules on instance subjects', async () => {
    const permit = await loadAs('emma@example.com', ['salary_report']);
    const allowed = permit
      .getCaslJson()
      .filter((rule) => !rule.inverted)
      .map((rule) => `${rule.action} ${rule.subject}`);
    expect(allowed).toEqual(['list-documents Category:hr', 'read Document:salary_report']);
  });
});
