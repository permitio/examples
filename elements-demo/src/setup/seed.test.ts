import { describe, expect, it } from 'vitest';
import { PERSONAS } from '@/lib/personas';
import { seedRequests } from '@/setup/seed';

const scope = { project: 'p1', environment: 'e1' };

describe('seedRequests', () => {
  const requests = seedRequests(scope, PERSONAS);

  it('creates the document resource first, then the roles with their permissions', () => {
    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/v2/schema/p1/e1/resources',
      body: { key: 'document', name: 'Document', actions: { read: {}, update: {}, delete: {} } },
      accept: [409],
    });
    expect(requests.slice(1, 4).map(({ body }) => body)).toEqual([
      {
        key: 'admin',
        name: 'Admin',
        permissions: ['document:read', 'document:update', 'document:delete'],
      },
      { key: 'editor', name: 'Editor', permissions: ['document:read', 'document:update'] },
      { key: 'viewer', name: 'Viewer', permissions: ['document:read'] },
    ]);
  });

  it('creates the roles on one document, and a document in each tenant', () => {
    const bodiesOf = (path: string) =>
      requests.filter((request) => request.path.endsWith(path)).map(({ body }) => body);
    expect(bodiesOf('/resources/document/roles')).toEqual([
      { key: 'owner', name: 'Owner', permissions: ['read', 'update', 'delete'] },
      { key: 'contributor', name: 'Contributor', permissions: ['read', 'update'] },
    ]);
    expect(bodiesOf('/resource_instances')).toEqual([
      { key: 'handbook', resource: 'document', tenant: 'default' },
      { key: 'east-handbook', resource: 'document', tenant: 'east' },
    ]);
  });

  it('makes the admin of each tenant the owner of its document, after every user exists', () => {
    expect(requests.slice(-2).map(({ body }) => body)).toEqual([
      {
        user: 'alice@example.com',
        role: 'owner',
        resource_instance: 'document:handbook',
        tenant: 'default',
      },
      {
        user: 'bob@example.com',
        role: 'owner',
        resource_instance: 'document:east-handbook',
        tenant: 'east',
      },
    ]);
  });

  it('creates both tenants', () => {
    const tenants = requests.filter(({ path }) => path.endsWith('/tenants'));
    expect(tenants.map(({ body }) => body)).toEqual([
      { key: 'default', name: 'Default Tenant' },
      { key: 'east', name: 'East Office' },
    ]);
  });

  it('writes the tenants before the users, and the users before their roles', () => {
    const kinds = requests.map(({ path }) => path.split('/').at(-1)?.split('%')[0]);
    const tenant = kinds.lastIndexOf('tenants');
    const firstUser = requests.findIndex(({ method }) => method === 'PUT');
    const firstRole = kinds.indexOf('role_assignments');
    expect(tenant).toBeGreaterThan(0);
    expect(firstUser).toBeGreaterThan(tenant);
    expect(firstRole).toBeGreaterThan(firstUser + PERSONAS.length - 1);
  });

  it('upserts each user by key, URL-encoded, with their name', () => {
    expect(requests).toContainEqual({
      method: 'PUT',
      path: '/v2/facts/p1/e1/users/bob%40example.com',
      body: {
        key: 'bob@example.com',
        email: 'bob@example.com',
        first_name: 'Bob',
        last_name: 'Editor',
      },
    });
  });

  it('assigns each user their role in every tenant they belong to', () => {
    const assignments = requests.filter(({ path }) => path.endsWith('/role_assignments'));
    expect(assignments.map(({ body }) => body)).toContainEqual({
      user: 'bob@example.com',
      role: 'editor',
      tenant: 'default',
    });
    expect(assignments.map(({ body }) => body)).toContainEqual({
      user: 'bob@example.com',
      role: 'admin',
      tenant: 'east',
    });
  });

  it('treats "already exists" as done on every create, so setup can run again', () => {
    for (const request of requests) {
      expect(request.method === 'PUT' || request.accept?.includes(409)).toBe(true);
    }
  });
});
