/**
 * A stand-in for the PDP and Permit's API, so the tests need no Permit account: an HTTP server over
 * e2e/permit-model.ts that answers the calls permit-prisma makes. Those are `/allowed` (checks),
 * `/user-permissions` (data filtering and field masking), and the API-key scope and tenant list the
 * SDK reads when it starts. Anything else gets a 404 and a line on stderr. A new `/allowed` or
 * `/user-permissions` call then fails the tests; the SDK ignores a failed startup call, so a change
 * there shows only on stderr. Not in the Docker image.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PermitModel } from '#e2e/permit-model';
import { TENANT } from '#src/policy';

const SCOPE = { organization_id: 'e2e-org', project_id: 'e2e-project', environment_id: 'e2e-env' };

/** A PDP endpoint the tests can make fail, to check that the app fails closed. */
export type Endpoint = 'allowed' | 'user-permissions';

export interface StandInPdp {
  url: string;
  /** The endpoints that answer 500 until they are removed from the set. */
  failing: Set<Endpoint>;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.map(String) : undefined;
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? undefined : JSON.parse(text);
}

function send(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function userKey(input: unknown): string | undefined {
  if (!isObject(input) || !isObject(input['user'])) return undefined;
  const key = input['user']['key'];
  return typeof key === 'string' ? key : undefined;
}

/** Answers one check: the user may take the action on `type:key`. */
function allowed(model: PermitModel, input: unknown): boolean {
  const user = userKey(input);
  if (user === undefined || !isObject(input) || !isObject(input['resource'])) return false;
  const { type, key } = input['resource'];
  const action = input['action'];
  if (typeof type !== 'string' || typeof key !== 'string' || typeof action !== 'string')
    return false;
  return model.check(user, action, `${type}:${key}`);
}

/**
 * Starts the stand-in on `port` (0 picks a free one) of 127.0.0.1.
 *
 * @param model - The policy and roles it answers from.
 */
export async function startStandInPdp(model: PermitModel, port = 0): Promise<StandInPdp> {
  const failing = new Set<Endpoint>();

  async function route(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? '/', 'http://stand-in').pathname;
    const call = `${req.method} ${path}`;
    if (call === 'GET /healthy') return send(res, 200, { status: 'ok' });
    if (!/^Bearer \S+$/.test(req.headers.authorization ?? ''))
      return send(res, 401, { detail: 'Send the API key as Authorization: Bearer <key>' });

    if (call === 'POST /allowed') {
      if (failing.has('allowed')) return send(res, 500, { detail: 'stand-in PDP failure' });
      return send(res, 200, { allow: allowed(model, await body(req)) });
    }
    if (call === 'POST /user-permissions') {
      if (failing.has('user-permissions'))
        return send(res, 500, { detail: 'stand-in PDP failure' });
      const input = await body(req);
      const user = userKey(input);
      if (user === undefined || !isObject(input))
        return send(res, 400, { detail: 'Send the user' });
      const answer = model.userPermissions(user, {
        tenants: strings(input['tenants']),
        resources: strings(input['resources']),
        resourceTypes: strings(input['resource_types']),
      });
      return send(res, 200, answer);
    }
    if (call === 'GET /v2/api-key/scope') return send(res, 200, SCOPE);
    if (call === `GET /v2/facts/${SCOPE.project_id}/${SCOPE.environment_id}/tenants`)
      return send(res, 200, [{ key: TENANT, name: 'Default Tenant' }]);

    console.error(`stand-in PDP: nothing answers ${call}`);
    return send(res, 404, { detail: `The stand-in has no ${call}` });
  }

  const server = createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      console.error('stand-in PDP:', err);
      send(res, 400, { detail: String(err) });
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: bound } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${bound}`,
    failing,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err === undefined ? resolve() : reject(err)));
      }),
  };
}
