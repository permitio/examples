// Next.js inlines these at build time only when they are read as `process.env.NAME`, so they are
// declared here rather than read through the index signature.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly NEXT_PUBLIC_SUPABASE_URL?: string;
    readonly NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
  }
}
