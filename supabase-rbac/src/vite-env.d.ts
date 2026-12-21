/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Local Supabase's API URL, from `supabase status`. */
  readonly VITE_SUPABASE_URL?: string;
  /** Local Supabase's anon key, from `supabase status`. */
  readonly VITE_SUPABASE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
