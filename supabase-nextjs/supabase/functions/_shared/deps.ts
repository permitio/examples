/**
 * The Deno side of the Edge Functions: the Permit SDK and the Supabase client behind the interfaces
 * in handlers.ts, and the HTTP wrapper every function's index.ts uses.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { Permit } from 'npm:permitio@2.7.7';
import type { Deps, PermitPort, Result } from './handlers.ts';

function env(name: string): string {
  const value = Deno.env.get(name);
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set. Export it before \`supabase start\` (see .env.example).`);
  }
  return value;
}

const permit = new Permit({
  token: env('PERMIT_API_KEY'),
  apiUrl: env('PERMIT_API_URL'),
  pdp: env('PERMIT_PDP_URL'),
  // Every caller reports its own errors; the SDK would log each 409 as an error too.
  log: { level: 'silent' },
});

/** The HTTP status of a failed Permit API call, or undefined for other errors. */
function permitStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Runs a Permit write; a 409 (it exists already) counts as done. */
async function idempotent(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (permitStatus(error) !== 409) throw error;
  }
}

const permitPort: PermitPort = {
  check: (user, action, resource) => permit.check(user, action, resource),
  syncUser: async (user) => {
    await permit.api.users.sync(user);
  },
  assignRole: (assignment) => idempotent(() => permit.api.roleAssignments.assign(assignment)),
  createResourceInstance: (instance) =>
    idempotent(() => permit.api.resourceInstances.create(instance)),
};

/** The dependencies for one request: its caller comes from its Authorization header. */
function depsFor(req: Request): Deps {
  const authorization = req.headers.get('Authorization') ?? '';
  const supabase = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    caller: async () => {
      const token = authorization.replace(/^Bearer\s+/i, '');
      if (token === '') return null;
      const { data, error } = await supabase.auth.getUser(token);
      if (error !== null) return null;
      const userName: unknown = data.user.user_metadata['user_name'];
      return {
        id: data.user.id,
        ...(data.user.email === undefined ? {} : { email: data.user.email }),
        ...(typeof userName === 'string' ? { userName } : {}),
      };
    },
    pollCreator: async (pollId) => {
      const { data, error } = await supabase
        .from('polls')
        .select('created_by')
        .eq('id', pollId)
        .maybeSingle();
      if (error !== null) throw new Error(`Reading poll ${pollId} failed: ${error.message}`);
      return data === null ? null : String(data.created_by);
    },
    permit: permitPort,
  };
}

/** The browser calls the functions from the app's origin, so every answer carries CORS headers. */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply({ status, body }: Result): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

/**
 * Serves one function: answers the CORS preflight, parses the JSON body and turns a thrown error
 * into a 500 that names the function (the details go to the function's log only).
 */
export function serve(name: string, handle: (body: unknown, deps: Deps) => Promise<Result>): void {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
    if (req.method !== 'POST') return reply({ status: 405, body: { error: 'Use POST.' } });
    let body: unknown = {};
    const text = await req.text();
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        return reply({ status: 400, body: { error: 'The body is not JSON.' } });
      }
    }
    try {
      return reply(await handle(body, depsFor(req)));
    } catch (error) {
      console.error(`${name} failed:`, error instanceof Error ? error.message : error);
      return reply({ status: 500, body: { error: `${name} failed. See the function log.` } });
    }
  });
}
