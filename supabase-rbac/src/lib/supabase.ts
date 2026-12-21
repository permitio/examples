import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;
if (url === undefined || url === '' || key === undefined || key === '') {
  throw new Error(
    'VITE_SUPABASE_URL and VITE_SUPABASE_KEY are not set. Copy .env.example to .env and fill them ' +
      'in from `supabase status`.',
  );
}

/**
 * The browser's Supabase client, one for the whole app. It keeps the signed-in session in local
 * storage and refreshes its access token, and `functions.invoke` sends that token to the Edge
 * Functions.
 */
export const supabase = createClient(url, key);
