/**
 * The Deno side of the Edge Functions: the Permit SDK and the Supabase clients behind the
 * interfaces in handlers.ts, and the HTTP wrapper every function's index.ts uses.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { Permit } from 'npm:permitio@3.1.0';
import type { Deps, PermitPort, Result, TodoStore } from './handlers.ts';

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

const permitPort: PermitPort = {
  check: (user, action, resource) => permit.check(user, action, resource),
  syncUser: async (user) => {
    await permit.api.users.sync(user);
  },
  userExists: async (key) => {
    try {
      await permit.api.users.get(key);
      return true;
    } catch (error) {
      if (permitStatus(error) === 404) return false;
      throw error;
    }
  },
  assignRole: async (assignment) => {
    try {
      await permit.api.roleAssignments.assign(assignment);
    } catch (error) {
      // 409: the user has the role already.
      if (permitStatus(error) !== 409) throw error;
    }
  },
};

/**
 * The service-role client: it bypasses row-level security, so only the `todos` function writes with
 * it, after Permit allowed the write.
 */
const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const todoStore: TodoStore = {
  insert: async (todo) => {
    const { error } = await admin.from('TODOS').insert({ todo });
    if (error !== null) throw new Error(`Inserting a to-do failed: ${error.message}`);
  },
  update: async (id, patch) => {
    const { data, error } = await admin.from('TODOS').update(patch).eq('id', id).select('id');
    if (error !== null) throw new Error(`Updating to-do ${id} failed: ${error.message}`);
    return data.length > 0;
  },
  remove: async (id) => {
    const { data, error } = await admin.from('TODOS').delete().eq('id', id).select('id');
    if (error !== null) throw new Error(`Deleting to-do ${id} failed: ${error.message}`);
    return data.length > 0;
  },
};

/** The dependencies for one request: its caller comes from its Authorization header. */
function depsFor(req: Request): Deps {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  return {
    caller: async () => {
      if (token === '') return null;
      const { data, error } = await admin.auth.getUser(token);
      if (error !== null) return null;
      return {
        id: data.user.id,
        ...(data.user.email === undefined ? {} : { email: data.user.email }),
      };
    },
    permit: permitPort,
    todos: todoStore,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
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
