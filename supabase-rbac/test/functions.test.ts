import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { changeTodo, checkPermission, createUser } from '@/lib/functions';

/** A Supabase client whose `functions.invoke` answers like functions-js for the given status. */
function fakeSupabase(status: number, body: Record<string, unknown>) {
  const invoke = vi.fn(async () => {
    const response = new Response(JSON.stringify(body), { status });
    if (status < 300) return { data: body, error: null, response };
    const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
      context: response,
    });
    return { data: null, error, response };
  });
  return { invoke, supabase: { functions: { invoke } } as unknown as SupabaseClient };
}

describe('createUser', () => {
  it('calls the createUser function with an empty body', async () => {
    const { invoke, supabase } = fakeSupabase(200, { message: 'User synced.' });
    await createUser(supabase);
    expect(invoke).toHaveBeenCalledWith('createUser', { body: {} });
  });

  it('throws the function’s error message', async () => {
    const { supabase } = fakeSupabase(500, { error: 'createUser failed. See the function log.' });
    await expect(createUser(supabase)).rejects.toThrow(
      'createUser: createUser failed. See the function log.',
    );
  });
});

describe('checkPermission', () => {
  it.each([true, false])('answers the permitted flag (%s)', async (permitted) => {
    const { invoke, supabase } = fakeSupabase(200, { permitted });
    await expect(checkPermission(supabase, 'delete')).resolves.toBe(permitted);
    expect(invoke).toHaveBeenCalledWith('check-permission', { body: { action: 'delete' } });
  });

  it('throws on a 401, with the status when the body has no error', async () => {
    const { supabase } = fakeSupabase(401, {});
    await expect(checkPermission(supabase, 'create')).rejects.toThrow('check-permission: HTTP 401');
  });
});

describe('changeTodo', () => {
  it('resolves done on a 200', async () => {
    const { invoke, supabase } = fakeSupabase(200, { permitted: true });
    await expect(changeTodo(supabase, { action: 'create', todo: 'Ship it' })).resolves.toBe('done');
    expect(invoke).toHaveBeenCalledWith('todos', { body: { action: 'create', todo: 'Ship it' } });
  });

  it('resolves denied on a 403', async () => {
    const { supabase } = fakeSupabase(403, { error: 'Permit denied delete on todos.' });
    await expect(changeTodo(supabase, { action: 'delete', id: 1 })).resolves.toBe('denied');
  });

  it('throws on any other error status', async () => {
    const { supabase } = fakeSupabase(404, { error: 'No such to-do.' });
    await expect(changeTodo(supabase, { action: 'delete', id: 1 })).rejects.toThrow(
      'todos: No such to-do.',
    );
  });

  it('throws when the function cannot be reached', async () => {
    const invoke = vi.fn(async () => ({
      data: null,
      error: new Error('Failed to send a request to the Edge Function'),
    }));
    const supabase = { functions: { invoke } } as unknown as SupabaseClient;
    await expect(changeTodo(supabase, { action: 'delete', id: 1 })).rejects.toThrow(
      'todos: Failed to send a request to the Edge Function',
    );
  });
});
