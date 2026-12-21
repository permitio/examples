import type { SupabaseClient } from '@supabase/supabase-js';
import type { Action, TodoPatch } from '#functions/handlers';

/** A change to a to-do, as the `todos` Edge Function takes it. */
export type TodoChange =
  | { action: 'create'; todo: string }
  | ({ action: 'update'; id: number } & TodoPatch)
  | { action: 'delete'; id: number };

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Calls one of the Edge Functions with the signed-in user's access token, and returns its status
 * and JSON body, also when the status is an error.
 *
 * @throws when the function cannot be reached.
 */
async function invoke(supabase: SupabaseClient, name: string, body: object): Promise<Answer> {
  const { data, error, response } = await supabase.functions.invoke<Record<string, unknown>>(name, {
    body,
  });
  if (error === null) return { status: response?.status ?? 200, body: data ?? {} };
  const context: unknown = (error as { context?: unknown }).context;
  if (!(context instanceof Response)) throw new Error(`${name}: ${error.message}`);
  const answer: unknown = await context.json().catch(() => ({}));
  return {
    status: context.status,
    body: typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {},
  };
}

function failure(name: string, { status, body }: Answer): Error {
  const detail = typeof body['error'] === 'string' ? body['error'] : `HTTP ${status}`;
  return new Error(`${name}: ${detail}`);
}

/** Adds the signed-in user to Permit; a new user gets the Employee role. */
export async function createUser(supabase: SupabaseClient): Promise<void> {
  const answer = await invoke(supabase, 'createUser', {});
  if (answer.status !== 200) throw failure('createUser', answer);
}

/** Whether the PDP lets the signed-in user perform `action` on to-dos. */
export async function checkPermission(supabase: SupabaseClient, action: Action): Promise<boolean> {
  const answer = await invoke(supabase, 'check-permission', { action });
  if (answer.status !== 200) throw failure('check-permission', answer);
  return answer.body['permitted'] === true;
}

/**
 * Asks the `todos` Edge Function to make a change. It resolves `denied` when Permit does not allow
 * the signed-in user the change, and `done` once the change is made.
 *
 * @throws on any other failure, with the function's message.
 */
export async function changeTodo(
  supabase: SupabaseClient,
  change: TodoChange,
): Promise<'done' | 'denied'> {
  const answer = await invoke(supabase, 'todos', change);
  if (answer.status === 200) return 'done';
  if (answer.status === 403) return 'denied';
  throw failure('todos', answer);
}
