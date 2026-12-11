/**
 * The Permit policy this example runs on, as data. `src/setup.ts` writes it to a Permit
 * environment; the app checks against it.
 */
import type { ResourceCreate, RoleCreate } from 'permitio';

/** The resource both actions are checked on. */
export const RESOURCE_KEY = 'hello';

export const ACTIONS = ['say', 'wave'] as const;
export type Action = (typeof ACTIONS)[number];

export function isAction(value: string): value is Action {
  return (ACTIONS as readonly string[]).includes(value);
}

export const HELLO = {
  key: RESOURCE_KEY,
  name: 'Hello',
  description: 'The greeting the demo page sends',
  actions: { say: { name: 'Say' }, wave: { name: 'Wave' } },
} as const satisfies ResourceCreate & { actions: Record<Action, object> };

/** Every user is in this tenant: the example uses roles only, without tenants of its own. */
export const TENANT = 'default';

export const ROLES = [
  {
    key: 'admin',
    name: 'Admin',
    description: 'May say and wave hello',
    permissions: ['hello:say', 'hello:wave'],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'May only wave hello',
    permissions: ['hello:wave'],
  },
] as const satisfies readonly (RoleCreate & { permissions: readonly `hello:${Action}`[] })[];
export type RoleKey = (typeof ROLES)[number]['key'];

/** The role a signed-in user gets the first time the app syncs it, when it has none yet. */
export const DEFAULT_ROLE: RoleKey = 'viewer';

/** Whether a role may take an action, as ROLES says. The tests' stand-in PDP answers with it. */
export function roleAllows(role: string, action: Action): boolean {
  const found = ROLES.find((r) => r.key === role);
  return (
    found !== undefined && (found.permissions as readonly string[]).includes(`hello:${action}`)
  );
}
