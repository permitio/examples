import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answerPermitApi, answerTrino, type Fixture } from '#e2e/mock-pdp/server';
import {
  COLUMN_MASK_ACTION,
  ROW_FILTER_ACTIONS,
  roleAssignments,
  roles,
  tableResource,
  TABLES,
  users,
} from '@/setup/policy';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const fixture = JSON.parse(read('personas.json')) as Fixture;
const authzYaml = read('../../trino-authz.yaml');

/** The row filter expressions of trino-authz.yaml, by filter action. */
const yamlFilters = new Map(
  [...authzYaml.matchAll(/- action: (\w+)\s+expression: "([^"]+)"/g)].map(([, a, e]) => [a, e]),
);
const yamlMasks = [...authzYaml.matchAll(/view_expression: "([^"]+)"/g)].map(([, e]) => e);

const allowed = (role: string) =>
  Object.entries(fixture.roles[role]?.allow ?? {}).flatMap(([resource, actions]) =>
    actions.map((action) => `${resource}:${action}`),
  );

const input = (user: string, operation: string, resource?: object) => ({
  context: { identity: { user } },
  action: { operation, ...(resource && { resource }) },
});

const projectsTable = { catalogName: 'postgresql', schemaName: 'public', tableName: 'projects' };

describe('the mock PDP fixture matches the example policy', () => {
  it('grants each role exactly the permissions setup gives it', () => {
    for (const role of roles) {
      expect(allowed(role.key).toSorted(), role.key).toEqual(role.permissions?.toSorted());
    }
    expect(Object.keys(fixture.roles).toSorted()).toEqual(roles.map((r) => r.key).toSorted());
  });

  it('has the users setup creates, with their role assignments', () => {
    const expected = users.map(({ key, first_name, last_name, email }) => ({
      key,
      first_name,
      last_name,
      email,
      role: roleAssignments.find((a) => a.user === key)?.role ?? null,
    }));
    expect(fixture.users).toEqual(expected);
  });

  it("returns trino-authz.yaml's filters and masks for the actions each role has", () => {
    for (const role of roles) {
      const decisions = fixture.roles[role.key];
      for (const table of TABLES) {
        const resource = tableResource(table);
        const granted = (action: string) => role.permissions?.includes(`${resource}:${action}`);
        const filters = ROW_FILTER_ACTIONS[table].filter(granted).map((a) => yamlFilters.get(a));
        expect(decisions?.rowFilters[resource] ?? [], `${role.key} ${table}`).toEqual(filters);
        const mask = decisions?.columnMasks[resource]?.['description'];
        expect(mask, `${role.key} ${table}`).toBe(
          granted(COLUMN_MASK_ACTION) ? yamlMasks[TABLES.indexOf(table)] : undefined,
        );
      }
    }
  });
});

describe('answerTrino', () => {
  it('allows what the role has and denies a user with no role', () => {
    const allowedFor = (user: string, operation: string, resource?: object) =>
      answerTrino(fixture, '/trino/allowed', input(user, operation, resource)).body;
    const table = { table: { ...projectsTable, columns: ['id'] } };

    expect(allowedFor('admin', 'ExecuteQuery')).toEqual({ result: true });
    expect(allowedFor('dave', 'ExecuteQuery')).toEqual({ result: false });
    expect(allowedFor('bob', 'UpdateTableColumns', table)).toEqual({ result: true });
    expect(allowedFor('bob', 'DeleteFromTable', table)).toEqual({ result: false });
    expect(allowedFor('alice', 'UpdateTableColumns', table)).toEqual({ result: false });
    expect(allowedFor('alice', 'AccessCatalog', { catalog: { name: 'postgresql' } })).toEqual({
      result: true,
    });
    expect(allowedFor('admin', 'ImpersonateUser', { user: { user: 'bob' } })).toEqual({
      result: false,
    });
  });

  it("returns the viewer's row filter and nothing for the editor", () => {
    const filters = (user: string) =>
      answerTrino(
        fixture,
        '/trino/row-filter',
        input(user, 'GetRowFilters', { table: projectsTable }),
      ).body;
    expect(filters('alice')).toEqual({ result: [{ expression: "status = 'active'" }] });
    expect(filters('bob')).toEqual({ result: [] });
  });

  it('masks the description column at its index in the batch', () => {
    const column = (columnName: string) => ({ column: { ...projectsTable, columnName } });
    const body = {
      context: { identity: { user: 'alice' } },
      action: {
        operation: 'GetColumnMask',
        filterResources: [column('id'), column('name'), column('description')],
      },
    };
    expect(answerTrino(fixture, '/trino/batch-column-masking', body).body).toEqual({
      result: [{ index: 2, viewExpression: { expression: yamlMasks[0] } }],
    });
  });

  it('answers 404 for a route the PDP does not have', () => {
    expect(answerTrino(fixture, '/trino/other', input('admin', 'ExecuteQuery')).status).toBe(404);
  });
});

describe('answerPermitApi', () => {
  it('lists the users with their roles in the default tenant', () => {
    const { status, body } = answerPermitApi(fixture, '/v2/facts/p/e/users');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      total_count: 4,
      data: expect.arrayContaining([
        expect.objectContaining({ key: 'alice', roles: [{ role: 'viewer', tenant: 'default' }] }),
        expect.objectContaining({ key: 'dave', roles: [] }),
      ]),
    });
  });

  it('gives an environment-level scope and 404 for anything else', () => {
    expect(answerPermitApi(fixture, '/v2/api-key/scope').body).toHaveProperty('environment_id');
    expect(answerPermitApi(fixture, '/v2/schema/p/e/roles').status).toBe(404);
  });
});
