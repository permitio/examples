/**
 * A stand-in for the Permit PDP and API, for the end-to-end test only (`e2e/compose.yml`).
 *
 * It replays `permit-exchanges.json`: every request the setup and the app sent to a real PDP and to
 * Permit's API in a recorded run, with the answer each one got. A request is matched on its method,
 * path and JSON body. A request with no recorded match gets a 404 that names it, so a changed check
 * or write fails the test. Like the PDP, it rejects a request whose bearer token is not
 * `PDP_API_KEY`.
 *
 * `record` mode sits between the services and a real PDP and API, and writes the fixture: paths
 * that start with `/v1/` or `/v2/` go to `UPSTREAM_API_URL`, everything else to `UPSTREAM_PDP_URL`.
 * When the same request is sent more than once (setup asks the PDP until it has the policy), the
 * last answer is kept. The README's "End-to-end test" section shows how to record.
 *
 * It uses only Node's built-in modules, so it runs in a plain Node image:
 *
 * PDP_API_KEY=<any value> node e2e/permit-replay.ts UPSTREAM_PDP_URL=http://pdp:7000
 * UPSTREAM_API_URL=... node e2e/permit-replay.ts record
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

interface Exchange {
  request: { method: string; path: string; body: unknown };
  response: { status: number; body: unknown };
}

type Answer = (
  method: string,
  path: string,
  headers: Record<string, string>,
  raw: Buffer,
) => Promise<Exchange['response']>;

const FIXTURE =
  process.env['FIXTURE'] ?? new URL('permit-exchanges.json', import.meta.url).pathname;
const PORT = 7000;
const API_PREFIXES = ['/v1/', '/v2/'];
// Not forwarded in record mode: fetch sets them itself.
const HOP_HEADERS = new Set(['host', 'content-length', 'connection', 'accept-encoding']);
const FIXTURE_COMMENT =
  'Requests src/setup.ts and src/index.ts sent to a real PDP (permitio/pdp-v2) and Permit API ' +
  'in a run of the five scenarios, with each answer. Recorded by `permit-replay.ts record`; ' +
  'replayed by `permit-replay.ts` in CI.';

/** The body as JSON when it is JSON, as text otherwise, or null when empty. */
function parseBody(raw: Buffer): unknown {
  if (raw.length === 0) return null;
  const text = raw.toString('utf8');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** JSON with object keys sorted, so two bodies that differ only in key order match. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** What a request is matched on: method, path with query, and the body in canonical form. */
function matchKey(method: string, path: string, body: unknown): string {
  return `${method} ${path} ${canonical(body)}`;
}

function loadExchanges(path: string): Map<string, Exchange> {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { exchanges: Exchange[] };
  return new Map(
    data.exchanges.map((e) => [matchKey(e.request.method, e.request.path, e.request.body), e]),
  );
}

/** Writes the fixture file in one step, so a stopped recorder never leaves half a file. */
function saveExchanges(path: string, exchanges: Map<string, Exchange>): void {
  const data = { comment: FIXTURE_COMMENT, exchanges: [...exchanges.values()] };
  writeFileSync(`${path}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

function replayer(exchanges: Map<string, Exchange>): Answer {
  return async (method, path, _headers, raw) => {
    const key = matchKey(method, path, parseBody(raw));
    const exchange = exchanges.get(key);
    if (exchange !== undefined) return exchange.response;
    console.error(`permit replay: no recorded exchange for ${key}`);
    return { status: 404, body: { detail: `no recorded exchange for ${key}` } };
  };
}

function recorder(pdpUrl: string, apiUrl: string, path: string): Answer {
  const exchanges = new Map<string, Exchange>();
  return async (method, url, headers, raw) => {
    const upstream = API_PREFIXES.some((prefix) => url.startsWith(prefix)) ? apiUrl : pdpUrl;
    const response = await fetch(upstream.replace(/\/$/, '') + url, {
      method,
      headers,
      ...(raw.length > 0 ? { body: new Uint8Array(raw) } : {}),
    });
    const exchange: Exchange = {
      request: { method, path: url, body: parseBody(raw) },
      response: {
        status: response.status,
        body: parseBody(Buffer.from(await response.arrayBuffer())),
      },
    };
    exchanges.set(matchKey(method, url, exchange.request.body), exchange);
    saveExchanges(path, exchanges);
    return exchange.response;
  };
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (body === null) {
    res.writeHead(status).end();
    return;
  }
  const isText = typeof body === 'string';
  res
    .writeHead(status, { 'content-type': isText ? 'text/plain' : 'application/json' })
    .end(isText ? body : JSON.stringify(body));
}

/** Passes requests to `answer`: only those that carry `apiKey`, unless it is undefined. */
function serve(apiKey: string | undefined, answer: Answer, mode: string): void {
  createServer((req, res) => {
    void (async () => {
      const path = req.url ?? '/';
      const method = req.method ?? 'GET';
      if (method === 'GET' && (path === '/healthy' || path === '/ready'))
        return send(res, 200, { status: 'ok' });
      if (apiKey !== undefined && req.headers.authorization !== `Bearer ${apiKey}`)
        return send(res, 401, { detail: 'wrong or missing API key' });
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(req.headers))
        if (typeof value === 'string' && !HOP_HEADERS.has(name)) headers[name] = value;
      const { status, body } = await answer(method, path, headers, await readBody(req));
      console.error(`permit replay: ${method} ${path} -> ${String(status)}`);
      send(res, status, body);
    })().catch((err: unknown) => {
      console.error(`permit replay: ${req.method} ${req.url}: ${String(err)}`);
      send(res, 502, { detail: String(err) });
    });
    // All interfaces: it runs in a container, and the other services reach it as http://pdp:7000.
  }).listen(PORT, '0.0.0.0', () => {
    console.error(`permit replay listening on port ${String(PORT)}, ${mode}`);
  });
}

if (process.argv[2] === 'record') {
  const pdpUrl = process.env['UPSTREAM_PDP_URL'];
  const apiUrl = process.env['UPSTREAM_API_URL'];
  if (!pdpUrl || !apiUrl) {
    console.error('Set UPSTREAM_PDP_URL and UPSTREAM_API_URL to record.');
    process.exit(1);
  }
  // The real PDP and API check the key, so the recorder passes every request on.
  serve(undefined, recorder(pdpUrl, apiUrl, FIXTURE), `recording to ${FIXTURE}`);
} else {
  const apiKey = process.env['PDP_API_KEY'];
  if (!apiKey) {
    console.error('Set PDP_API_KEY: the stand-in accepts only requests that carry it.');
    process.exit(1);
  }
  serve(apiKey, replayer(loadExchanges(FIXTURE)), `replaying ${FIXTURE}`);
}
