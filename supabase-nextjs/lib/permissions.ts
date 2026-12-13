import type { SupabaseClient } from '@supabase/supabase-js';
import type { Operation } from '#functions/handlers';

/**
 * Calls one of the Edge Functions. `functions.invoke` sends the signed-in user's access token, and
 * the function acts for that user.
 *
 * @throws when the function answers an error, with the function's own message.
 */
async function invoke(
  supabase: SupabaseClient,
  name: string,
  body: Record<string, string>,
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.functions.invoke<Record<string, unknown>>(name, { body });
  if (error !== null) {
    let detail = error instanceof Error ? error.message : String(error);
    const context: unknown = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      const answer = (await context.json().catch(() => null)) as { error?: unknown } | null;
      if (typeof answer?.error === 'string') detail = answer.error;
    }
    throw new Error(`${name}: ${detail}`);
  }
  return data ?? {};
}

/** Whether the PDP lets the signed-in user perform `operation` on the poll. */
export async function checkPermission(
  supabase: SupabaseClient,
  operation: Operation,
  pollId: string,
): Promise<boolean> {
  const answer = await invoke(supabase, 'checkPermission', { operation, key: pollId });
  return answer['permitted'] === true;
}

/** Adds the signed-in user to Permit with the `authenticated` role. */
export async function syncUser(supabase: SupabaseClient): Promise<void> {
  await invoke(supabase, 'syncUser', {});
}

/** Adds a new poll to Permit and makes the signed-in user its `creator`. */
export async function assignCreatorRole(supabase: SupabaseClient, pollId: string): Promise<void> {
  await invoke(supabase, 'updateCreatorRole', { pollId });
}
