/**
 * What the three Edge Functions do, without Deno or the SDKs: each `index.ts` builds the real
 * dependencies (`deps.ts`) and passes the request body here. The unit tests pass fakes.
 *
 * Every function acts for the signed-in user of the request's access token, never for a user ID in
 * the URL or the body, so one user cannot sync, check or act as another.
 */

/** The Permit resource type of a to-do, and the tenant every user and role lives in. */
export const RESOURCE = 'todo';
export const TENANT = 'todo-tenant';

/** The roles of the policy. Every new user gets `Employee`; an admin promotes users to `Admin`. */
export const ADMIN_ROLE = 'Admin';
export const EMPLOYEE_ROLE = 'Employee';

/** The actions on a to-do. Reading needs no check: anyone may read the list. */
export const ACTIONS = ['create', 'read', 'update', 'delete'] as const;
export type Action = (typeof ACTIONS)[number];

/** How long createUser waits for the PDP to learn a new user's role: 20 checks, 500 ms apart. */
export const SYNC_CHECKS = 20;
export const SYNC_INTERVAL_MS = 500;

/** The longest to-do text the app stores. */
export const MAX_TODO_LENGTH = 200;

/** The signed-in user of the request. */
export interface Caller {
  id: string;
  email?: string;
}

/** The Permit calls the functions make. `deps.ts` maps them onto the Permit SDK. */
export interface PermitPort {
  check(user: string, action: string, resource: { type: string; tenant: string }): Promise<boolean>;
  /** Whether Permit has the user already. */
  userExists(key: string): Promise<boolean>;
  syncUser(user: { key: string; email?: string }): Promise<void>;
  /** Assigns a role. Resolves when the user has it, also when they had it already. */
  assignRole(assignment: { user: string; role: string; tenant: string }): Promise<void>;
}

/** A change to a to-do's text or done state. */
export type TodoPatch = { todo: string } | { isdone: boolean };

/** The writes on the `TODOS` table, made with the service role after Permit allowed them. */
export interface TodoStore {
  insert(todo: string): Promise<void>;
  /** Resolves false when there is no such to-do. */
  update(id: number, patch: TodoPatch): Promise<boolean>;
  /** Resolves false when there is no such to-do. */
  remove(id: number): Promise<boolean>;
}

export interface Deps {
  /** The user of the request's access token, or null without a valid one. */
  caller(): Promise<Caller | null>;
  permit: PermitPort;
  todos: TodoStore;
  /** Waits `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
}

export interface Result {
  status: number;
  body: Record<string, unknown>;
}

const UNAUTHENTICATED: Result = { status: 401, body: { error: 'Sign in first.' } };

function field(body: unknown, name: string): unknown {
  if (typeof body !== 'object' || body === null) return undefined;
  return (body as Record<string, unknown>)[name];
}

function isAction(value: unknown): value is Action {
  return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value);
}

/**
 * createUser: adds the signed-in user to Permit (key: the Supabase user ID, and their email) and,
 * the first time only, gives them `Employee` in `todo-tenant`, then waits up to 10 seconds for the
 * PDP to allow them `read`. The app calls it after sign-up. Calling it again only updates the
 * email, so a user whose role an admin changed or removed cannot get `Employee` back this way.
 */
export async function createUser(deps: Deps): Promise<Result> {
  const caller = await deps.caller();
  if (caller === null) return UNAUTHENTICATED;
  const isNew = !(await deps.permit.userExists(caller.id));
  await deps.permit.syncUser({
    key: caller.id,
    ...(caller.email === undefined ? {} : { email: caller.email }),
  });
  if (!isNew) return { status: 200, body: { message: 'User synced.' } };
  await deps.permit.assignRole({ user: caller.id, role: EMPLOYEE_ROLE, tenant: TENANT });
  // The PDP learns the new role from Permit a moment later. Answer once it has, so the app's first
  // permission checks already see it.
  for (let attempt = 1; attempt <= SYNC_CHECKS; attempt += 1) {
    if (await deps.permit.check(caller.id, 'read', { type: RESOURCE, tenant: TENANT })) {
      return { status: 200, body: { message: 'User created with the Employee role.' } };
    }
    if (attempt < SYNC_CHECKS) await deps.sleep(SYNC_INTERVAL_MS);
  }
  return {
    status: 200,
    body: { message: 'User created with the Employee role; the PDP has not loaded it yet.' },
  };
}

/** check-permission: asks the PDP whether the signed-in user may perform `action` on to-dos. */
export async function checkPermission(body: unknown, deps: Deps): Promise<Result> {
  const action = field(body, 'action');
  if (!isAction(action)) {
    return { status: 400, body: { error: `action must be one of ${ACTIONS.join(', ')}.` } };
  }
  const caller = await deps.caller();
  if (caller === null) return UNAUTHENTICATED;
  const permitted = await deps.permit.check(caller.id, action, { type: RESOURCE, tenant: TENANT });
  return { status: 200, body: { permitted } };
}

/** A parsed `todos` request, or the 400 that explains what is wrong with it. */
type TodoRequest =
  | { action: 'create'; todo: string }
  | { action: 'update'; id: number; patch: TodoPatch }
  | { action: 'delete'; id: number };

function parseText(value: unknown): string | Result {
  if (typeof value !== 'string' || value.trim() === '') {
    return { status: 400, body: { error: 'todo must be a non-empty string.' } };
  }
  if (value.trim().length > MAX_TODO_LENGTH) {
    return { status: 400, body: { error: `todo must be at most ${MAX_TODO_LENGTH} characters.` } };
  }
  return value.trim();
}

function parseTodoRequest(body: unknown): TodoRequest | Result {
  const action = field(body, 'action');
  if (action === 'create') {
    const todo = parseText(field(body, 'todo'));
    return typeof todo === 'string' ? { action, todo } : todo;
  }
  if (action !== 'update' && action !== 'delete') {
    return { status: 400, body: { error: 'action must be one of create, update, delete.' } };
  }
  const id = field(body, 'id');
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
    return { status: 400, body: { error: 'id must be a to-do ID.' } };
  }
  if (action === 'delete') return { action, id };
  const isdone = field(body, 'isdone');
  if (typeof isdone === 'boolean') return { action, id, patch: { isdone } };
  const todo = parseText(field(body, 'todo'));
  return typeof todo === 'string' ? { action, id, patch: { todo } } : todo;
}

/**
 * todos: creates, updates or deletes a to-do, once the PDP allows the signed-in user that action.
 * The browser cannot write the table itself (row-level security allows it reads only), so this
 * check is the one every change goes through. A denial answers 403 and changes nothing.
 */
export async function todos(body: unknown, deps: Deps): Promise<Result> {
  const request = parseTodoRequest(body);
  if ('status' in request) return request;
  const caller = await deps.caller();
  if (caller === null) return UNAUTHENTICATED;
  const permitted = await deps.permit.check(caller.id, request.action, {
    type: RESOURCE,
    tenant: TENANT,
  });
  if (!permitted) {
    return {
      status: 403,
      body: { error: `Permit denied ${request.action} on todos.`, permitted: false },
    };
  }
  if (request.action === 'create') {
    await deps.todos.insert(request.todo);
    return { status: 200, body: { permitted: true } };
  }
  const found =
    request.action === 'update'
      ? await deps.todos.update(request.id, request.patch)
      : await deps.todos.remove(request.id);
  if (!found) return { status: 404, body: { error: 'No such to-do.' } };
  return { status: 200, body: { permitted: true } };
}
