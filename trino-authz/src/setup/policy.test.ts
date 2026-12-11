import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COLUMN_MASK_ACTION,
  resources,
  ROW_FILTER_ACTIONS,
  roleAssignments,
  roles,
  tableResource,
  users,
} from '@/setup/policy';

const actionsOf = new Map(
  resources.map((resource) => [resource.key, Object.keys(resource.actions ?? {})]),
);

const yaml = readFileSync(resolve(import.meta.dirname, '../../trino-authz.yaml'), 'utf8');

describe('the policy setup writes', () => {
  it('grants only actions its resources have', () => {
    for (const role of roles) {
      for (const permission of role.permissions ?? []) {
        const [resource = '', action = ''] = permission.split(':');
        expect(actionsOf.get(resource), `${role.key} ${permission}`).toContain(action);
      }
    }
  });

  it('assigns only roles and users it defines', () => {
    const roleKeys = roles.map((role) => role.key);
    const userKeys = users.map((user) => user.key);
    for (const { user, role } of roleAssignments) {
      expect(roleKeys).toContain(role);
      expect(userKeys).toContain(user);
    }
  });

  it('has an action for every row filter and column mask in trino-authz.yaml', () => {
    const filterActions = [...yaml.matchAll(/- action: (\w+)/g)].map((match) => match[1]);
    expect(filterActions).toEqual(Object.values(ROW_FILTER_ACTIONS).flat());
    expect(yaml).toContain(`action: ${COLUMN_MASK_ACTION}`);
    for (const table of ['projects', 'tasks'] as const) {
      expect(yaml).toContain(`${tableResource(table)}:`);
      expect(actionsOf.get(tableResource(table))).toEqual(
        expect.arrayContaining([...ROW_FILTER_ACTIONS[table], COLUMN_MASK_ACTION]),
      );
    }
  });

  it('gives the viewer one row filter per table, and nobody a delete but the admin', () => {
    const permissionsOf = (key: string) => roles.find((role) => role.key === key)?.permissions;
    const viewer = permissionsOf('viewer') ?? [];
    for (const table of ['projects', 'tasks'] as const) {
      const filters = ROW_FILTER_ACTIONS[table].map(
        (action) => `${tableResource(table)}:${action}`,
      );
      expect(viewer.filter((permission) => filters.includes(permission))).toHaveLength(1);
    }
    const deleters = roles.filter((role) =>
      role.permissions?.some((permission) => permission.endsWith(':DeleteFromTable')),
    );
    expect(deleters.map((role) => role.key)).toEqual(['admin']);
  });
});
