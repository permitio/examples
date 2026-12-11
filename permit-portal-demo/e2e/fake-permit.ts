// A test-only stand-in for the PDP and Permit's API, for the visual smoke test. It answers from a
// fixture of recorded decisions and API reads, so CI needs no Permit environment and no API key.
//
// Playwright starts it (playwright.config.ts). With FAKE_PERMIT_RECORD_PDP and
// FAKE_PERMIT_RECORD_API set to a real PDP and API, it records instead: it forwards every request
// to a real PDP and API and writes what they answered into the fixture. The fixture never holds a
// credential: request headers are not recorded, and the environment's project and environment ids
// are replaced with placeholders.
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  apiKey,
  checkKey,
  emptyFixture,
  type Fixture,
  idForms,
  normalizeIds,
  permissionsKey,
  type PdpCheck,
  type PdpPermissionsQuery,
  sortedFixture,
} from '#e2e/fixture';

const port = Number(process.env['FAKE_PERMIT_PORT'] || 7710);
const fixturePath =
  process.env['FAKE_PERMIT_FIXTURE'] ||
  fileURLToPath(new URL('fixtures/permit.json', import.meta.url));
const recordPdp = process.env['FAKE_PERMIT_RECORD_PDP'];
const recordApi = process.env['FAKE_PERMIT_RECORD_API'];
const recording = recordPdp !== undefined && recordApi !== undefined;

/** The ids record mode found in Permit's answers, and the placeholder each becomes. */
const placeholders = new Map<string, string>();
const fixture: Fixture = recording
  ? emptyFixture()
  : (JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture);
/** Requests the fixture had no answer for. The test fails on any. */
const unmatched: string[] = [];

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function save(): void {
  writeFileSync(fixturePath, `${JSON.stringify(sortedFixture(fixture), null, 2)}\n`);
}

async function forward(
  base: string,
  req: IncomingMessage,
  body: string,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const auth = req.headers.authorization;
  if (auth !== undefined) headers['authorization'] = auth;
  // Only the path and query come from the request: it always goes to `base`, whatever the client
  // sent.
  const incoming = new URL(req.url ?? '/', 'http://fake-permit');
  const target = new URL(base);
  target.pathname = incoming.pathname;
  target.search = incoming.search;
  const res = await fetch(target, {
    method: req.method ?? 'GET',
    headers,
    ...(body === '' ? {} : { body }),
  });
  const text = await res.text();
  return { status: res.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
}

/** Learns the placeholders from the API key's scope, the SDK's first call to the API. */
function learnScope(json: unknown): void {
  if (typeof json !== 'object' || json === null) return;
  const scope = json as Record<string, unknown>;
  for (const [field, placeholder] of [
    ['organization_id', 'fake-organization'],
    ['project_id', 'fake-project'],
    ['environment_id', 'fake-environment'],
  ] as const) {
    const id = scope[field];
    if (typeof id === 'string') for (const form of idForms(id)) placeholders.set(form, placeholder);
  }
}

async function onCheck(req: IncomingMessage, res: ServerResponse, body: string): Promise<void> {
  const check = JSON.parse(body) as PdpCheck;
  const key = checkKey(check);
  if (recording) {
    const answer = await forward(recordPdp, req, body);
    const allow = (answer.json as { allow?: unknown } | null)?.allow;
    if (typeof allow === 'boolean') {
      fixture.checks[key] = allow;
      save();
    }
    send(res, answer.status, answer.json);
    return;
  }
  const allow = fixture.checks[key];
  if (allow === undefined) unmatched.push(`check ${key}`);
  send(res, 200, { allow: allow === true });
}

async function onBulk(req: IncomingMessage, res: ServerResponse, body: string): Promise<void> {
  const checks = JSON.parse(body) as PdpCheck[];
  if (recording) {
    const answer = await forward(recordPdp, req, body);
    const decisions = (answer.json as { allow?: Array<{ allow?: unknown }> } | null)?.allow;
    checks.forEach((check, i) => {
      const allow = decisions?.[i]?.allow;
      if (typeof allow === 'boolean') fixture.checks[checkKey(check)] = allow;
    });
    save();
    send(res, answer.status, answer.json);
    return;
  }
  const allow = checks.map((check) => {
    const key = checkKey(check);
    const decision = fixture.checks[key];
    if (decision === undefined) unmatched.push(`check ${key}`);
    return { allow: decision === true };
  });
  send(res, 200, { allow });
}

async function onPermissions(
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
): Promise<void> {
  const key = permissionsKey(JSON.parse(body) as PdpPermissionsQuery);
  if (recording) {
    const answer = await forward(recordPdp, req, body);
    if (answer.status === 200) {
      fixture.permissions[key] = answer.json;
      save();
    }
    send(res, answer.status, answer.json);
    return;
  }
  const answer = fixture.permissions[key];
  if (answer === undefined) {
    unmatched.push(`user-permissions ${key}`);
    send(res, 200, {});
    return;
  }
  send(res, 200, answer);
}

async function onApi(req: IncomingMessage, res: ServerResponse, body: string): Promise<void> {
  const method = req.method ?? 'GET';
  if (recording) {
    // The SDK only knows the placeholders, so the real API is asked with the real ids again.
    const realIds = new Map<string, string>();
    for (const [id, placeholder] of placeholders)
      if (!realIds.has(placeholder)) realIds.set(placeholder, id);
    req.url = normalizeIds(req.url ?? '/', realIds);
    const answer = await forward(recordApi, req, normalizeIds(body, realIds));
    if (req.url.startsWith('/v2/api-key/scope')) learnScope(answer.json);
    const json = normalizeIds(answer.json, placeholders);
    if (method === 'GET') {
      fixture.api[apiKey(method, normalizeIds(req.url ?? '/', placeholders))] = {
        status: answer.status,
        body: json,
      };
      save();
    }
    send(res, answer.status, json);
    return;
  }
  const key = apiKey(method, req.url ?? '/');
  const answer = fixture.api[key];
  if (answer === undefined) {
    unmatched.push(`api ${key}`);
    send(res, 404, { error: `No recorded answer for ${key}` });
    return;
  }
  send(res, answer.status, answer.body);
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://fake').pathname;
  if (path === '/__fake/health') return send(res, 200, { ok: true });
  if (path === '/__fake/unmatched') {
    if (req.method === 'DELETE') unmatched.length = 0;
    return send(res, 200, { unmatched });
  }
  const body = await bodyOf(req);
  if (path.startsWith('/v2/')) return onApi(req, res, body);
  if (req.method === 'POST' && path === '/allowed') return onCheck(req, res, body);
  if (req.method === 'POST' && path === '/allowed/bulk') return onBulk(req, res, body);
  if (req.method === 'POST' && path === '/user-permissions') return onPermissions(req, res, body);
  unmatched.push(`${req.method ?? 'GET'} ${path}`);
  return send(res, 404, { error: `The fake PDP does not answer ${path}` });
}

createServer((req, res) => {
  route(req, res).catch((error: unknown) => {
    console.error(`fake-permit: ${req.method} ${req.url}: ${String(error)}`);
    if (!res.headersSent) send(res, 500, { error: 'fake-permit failed' });
  });
}).listen(port, () => {
  console.log(`fake-permit on :${port} (${recording ? 'recording' : 'replaying'} ${fixturePath})`);
});
