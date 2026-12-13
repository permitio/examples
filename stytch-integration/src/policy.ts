/**
 * The Permit policy this example runs on, as data. `src/setup.ts` writes it to a Permit
 * environment. The role keys are Stytch role IDs: the sync assigns a member each of its Stytch
 * roles that has a Permit role with the same key, in the tenant of the member's organization.
 */
import type { ResourceCreate, RoleCreate } from 'permitio';

/** The resource the dashboard checks the actions on. */
export const RESOURCE_KEY = 'document';

export const ACTIONS = ['read', 'edit', 'delete'] as const;
export type Action = (typeof ACTIONS)[number];

export const DOCUMENT = {
  key: RESOURCE_KEY,
  name: 'Document',
  description: "A document in a Stytch organization's workspace",
  actions: { read: { name: 'Read' }, edit: { name: 'Edit' }, delete: { name: 'Delete' } },
} as const satisfies ResourceCreate & { actions: Record<Action, object> };

export const ROLES = [
  {
    // Stytch gives every member this role.
    key: 'stytch_member',
    name: 'Stytch member',
    description: 'Every Stytch member: may read documents',
    permissions: ['document:read'],
  },
  {
    // A custom role: create one with this role ID in Stytch's RBAC settings to use it.
    key: 'editor',
    name: 'Editor',
    description: 'May read and edit documents',
    permissions: ['document:read', 'document:edit'],
  },
  {
    // Stytch gives this role to members who administer their organization.
    key: 'stytch_admin',
    name: 'Stytch admin',
    description: 'An organization admin: may read, edit and delete documents',
    permissions: ['document:read', 'document:edit', 'document:delete'],
  },
] as const satisfies readonly (RoleCreate & {
  permissions: readonly `${typeof RESOURCE_KEY}:${Action}`[];
})[];

/** Whether a role may take an action, as ROLES says. The tests' stand-in PDPs answer with it. */
export function roleAllows(role: string, action: string): boolean {
  const found = ROLES.find((r) => r.key === role);
  return (
    found !== undefined &&
    (found.permissions as readonly string[]).includes(`${RESOURCE_KEY}:${action}`)
  );
}
