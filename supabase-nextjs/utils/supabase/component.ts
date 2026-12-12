import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | undefined;

/**
 * The browser's Supabase client. One instance serves the whole app, so there is one auth session
 * and one Realtime connection. Next.js inlines the two NEXT_PUBLIC_ values at build time.
 */
export function createClient(): SupabaseClient {
  if (client !== undefined) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url === undefined || url === '' || key === undefined || key === '') {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are not set. Copy .env.example ' +
        'to .env and fill them in from `supabase status`.',
    );
  }
  client = createSupabaseClient(url, key);
  return client;
}
