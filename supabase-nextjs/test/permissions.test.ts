import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { assignCreatorRole, checkPermission, syncUser } from '@/lib/permissions';

const POLL = '33333333-3333-4333-8333-333333333333';

/** A Supabase client whose `functions.invoke` answers with `answer`. */
function fakeSupabase(answer: { data: unknown; error: unknown }) {
  const invoke = vi.fn(async () => answer);
  const supabase = { functions: { invoke } } as unknown as SupabaseClient;
  return { supabase, invoke };
}

/** The error supabase-js returns for a function that answered an HTTP error. */
function httpError(status: number, body: unknown) {
  return Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: new Response(JSON.stringify(body), { status }),
  });
}

describe('checkPermission', () => {
  it('calls the function with the operation and poll, and returns its decision', async () => {
    const { supabase, invoke } = fakeSupabase({ data: { permitted: true }, error: null });
    await expect(checkPermission(supabase, 'vote', POLL)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith('checkPermission', {
      body: { operation: 'vote', key: POLL },
    });
  });

  it.each([{ permitted: false }, { permitted: 'yes' }, {}, null])(
    'counts the answer %j as a denial',
    async (data) => {
      const { supabase } = fakeSupabase({ data, error: null });
      await expect(checkPermission(supabase, 'delete', POLL)).resolves.toBe(false);
    },
  );

  it("throws with the function's own message when it answers an error", async () => {
    const { supabase } = fakeSupabase({
      data: null,
      error: httpError(400, { error: 'key must be a poll ID.' }),
    });
    await expect(checkPermission(supabase, 'read', POLL)).rejects.toThrow(
      'checkPermission: key must be a poll ID.',
    );
  });

  it('throws with the client error when there is no answer to read', async () => {
    const { supabase } = fakeSupabase({ data: null, error: new Error('Failed to fetch') });
    await expect(checkPermission(supabase, 'read', POLL)).rejects.toThrow(
      'checkPermission: Failed to fetch',
    );
  });

  it('keeps the client error when the answer is not JSON', async () => {
    const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
      context: new Response('<html>Bad gateway</html>', { status: 502 }),
    });
    const { supabase } = fakeSupabase({ data: null, error });
    await expect(checkPermission(supabase, 'read', POLL)).rejects.toThrow(
      'checkPermission: Edge Function returned a non-2xx status code',
    );
  });
});

describe('syncUser and assignCreatorRole', () => {
  it('call their functions with the expected bodies', async () => {
    const { supabase, invoke } = fakeSupabase({ data: { success: true }, error: null });
    await syncUser(supabase);
    await assignCreatorRole(supabase, POLL);
    expect(invoke.mock.calls).toEqual([
      ['syncUser', { body: {} }],
      ['updateCreatorRole', { body: { pollId: POLL } }],
    ]);
  });

  it('throw when the function fails', async () => {
    const { supabase } = fakeSupabase({
      data: null,
      error: httpError(403, { error: 'Only the poll creator can do this.' }),
    });
    await expect(assignCreatorRole(supabase, POLL)).rejects.toThrow(
      'updateCreatorRole: Only the poll creator can do this.',
    );
  });
});
