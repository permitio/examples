/**
 * A stand-in for Permit's API, its PDP and the PDP's OPA, for the browser test only: CI has no
 * Permit environment. It keeps the instances, relationships, role assignments, rule and custom Rego
 * module the app writes, and answers the PDP calls from e2e/pdp-answers.json, but only once the
 * state an approach needs is in place, as the real PDP does:
 *
 * - a diagnosis or practitioner check is allowed only while that instance exists;
 * - a single visit check is allowed only with custom.rego loaded or the allowed_visit rule set;
 * - a visit gets its derived roles only with allowed_user on bool_mark:1 and the visit synced.
 *
 * Any other route is a 404, so a call the mock does not cover fails the test.
 *
 * Run: `node e2e/mock-permit.ts` (MOCK_PERMIT_PORT, default 7768). It listens on 127.0.0.1 only.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { loadDataset } from '#src/data';

interface Answers {
  flat: Record<string, boolean>;
  single: Record<string, boolean>;
  graph: Record<string, string[]>;
}

interface Check {
  resource?: { type?: string; key?: string; attributes?: Record<string, unknown> };
}

const answers = JSON.parse(
  readFileSync(new URL('pdp-answers.json', import.meta.url), 'utf8'),
) as Answers;
const visits = loadDataset().Visit;

const instances = new Map<string, Record<string, unknown>>();
const tuples = new Set<string>();
const assignments = new Set<string>();
let allowedVisitRule = false;
let customRego = '';

const SHARED_RULES = {
  advertised_practitioner: { practitioner: ['read'] },
  non_consealed_diagnosis: { diagnosis: ['read'] },
  non_consealed_visit: { visit: ['read'] },
};

class NotCovered extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function paged<T>(items: T[], query: URLSearchParams): T[] {
  const page = Number(query.get('page') ?? '1');
  const size = Number(query.get('per_page') ?? '100');
  return items.slice((page - 1) * size, page * size);
}

function answer(table: Record<string, boolean>, key: string): boolean {
  const value = table[key];
  if (value === undefined) throw new NotCovered(`no recorded answer for ${key}`);
  return value;
}

function bulkAnswer(check: Check): boolean {
  const { type, key, attributes } = check.resource ?? {};
  if (type === 'visit' && key === undefined)
    return answer(answers.flat, `visit ${String(attributes?.['appointment_id'])}`);
  if ((type === 'diagnosis' || type === 'practitioner') && key !== undefined)
    return instances.has(`${type}:${key}`) && answer(answers.flat, `${type} ${key}`);
  throw new NotCovered(`unexpected bulk check on ${String(type)}`);
}

function singleAnswer(check: Check): boolean {
  const attributes = check.resource?.attributes ?? {};
  const visit = visits.find(
    (v) =>
      v.practitioner_id === attributes['practitioner_id'] &&
      v.concealed === attributes['concealed'] &&
      JSON.stringify(v.diagnosis) === JSON.stringify(attributes['diagnosis']),
  );
  if (check.resource?.type !== 'visit' || attributes['appointment_id'] !== '' || !visit)
    throw new NotCovered('a single check must be a data.json visit with an empty appointment_id');
  const synced =
    instances.has(`practitioner:${visit.practitioner_id}`) &&
    visit.diagnosis.every((d) => instances.has(`diagnosis:${d}`));
  const policy = allowedVisitRule || customRego.includes('allowed_visit_diagnoses');
  return synced && policy && answer(answers.single, visit.appointment_id);
}

function userPermissions(resources: string[]): Record<string, unknown> {
  const marked = assignments.has('fga_user|allowed_user|bool_mark:1');
  return Object.fromEntries(
    resources.map((ref) => {
      const id = ref.replace(/^visit:/, '');
      const roles = marked && instances.has(ref) ? (answers.graph[id] ?? []) : [];
      return [ref, { permissions: roles.length ? ['visit:read'] : [], roles }];
    }),
  );
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://mock');
  const route = `${req.method} ${url.pathname}`;
  const raw = await readBody(req);
  const body = raw && req.headers['content-type']?.includes('json') ? JSON.parse(raw) : raw;
  const facts = /^\/v2\/facts\/[^/]+\/[^/]+\/(.+)$/.exec(url.pathname)?.[1];
  const factsRoute = facts === undefined ? undefined : `${req.method} ${facts}`;

  if (route === 'GET /healthy') return send(res, 200, { status: 'ok' });
  if (route === 'GET /v2/api-key/scope')
    return send(res, 200, { organization_id: 'org', project_id: 'proj', environment_id: 'env' });

  if (route === 'POST /allowed/bulk')
    return send(res, 200, { allow: (body as Check[]).map((c) => ({ allow: bulkAnswer(c) })) });
  if (route === 'POST /allowed') return send(res, 200, { allow: singleAnswer(body as Check) });
  if (route === 'POST /user-permissions')
    return send(res, 200, userPermissions((body as { resources: string[] }).resources));

  if (route === 'PUT /v1/policies/custom/root.rego') {
    customRego = String(body);
    return send(res, 200, {});
  }
  // Setup applied terraform/main.tf long ago, as far as the mock goes: every module is there.
  if (
    req.method === 'GET' &&
    url.pathname.startsWith('/v1/policies/permit/generated/conditionset/')
  )
    return send(res, 200, { result: {} });
  if (route === 'GET /v1/data/role_assignments') {
    const roles = [...assignments]
      .filter((a) => a.startsWith('fga_user|') && a.endsWith('|__tenant:default'))
      .map((a) => a.split('|')[1]);
    return send(res, 200, { result: { 'user:fga_user': { '__tenant:default': roles } } });
  }
  if (route === 'GET /v1/data/condition_set_rules/__autogen_user')
    return send(res, 200, {
      result: { ...SHARED_RULES, allowed_visit: allowedVisitRule ? { visit: ['read'] } : {} },
    });

  if (factsRoute === 'GET resource_instances') {
    const type = url.searchParams.get('resource');
    const keys = [...instances.keys()].filter((ref) => ref.startsWith(`${type}:`));
    return send(
      res,
      200,
      paged(keys, url.searchParams).map((ref) => ({ key: ref.slice(ref.indexOf(':') + 1) })),
    );
  }
  if (factsRoute === 'POST resource_instances') {
    const { resource, key, attributes } = body as {
      resource: string;
      key: string;
      attributes?: Record<string, unknown>;
    };
    instances.set(`${resource}:${key}`, { ...attributes });
    return send(res, 200, { resource, key });
  }
  if (facts?.startsWith('resource_instances/') && req.method === 'DELETE') {
    const ref = decodeURIComponent(facts.slice('resource_instances/'.length));
    instances.delete(ref);
    for (const a of assignments) if (a.endsWith(`|${ref}`)) assignments.delete(a);
    return send(res, 204, {});
  }
  if (factsRoute === 'GET relationship_tuples') {
    const list = [...tuples].map((t) => {
      const [subject, relation, object] = t.split('|');
      return { subject, relation, object };
    });
    return send(res, 200, paged(list, url.searchParams));
  }
  if (factsRoute === 'POST relationship_tuples' || factsRoute === 'DELETE relationship_tuples') {
    const { subject, relation, object } = body as Record<string, string>;
    const tuple = `${subject}|${relation}|${object}`;
    if (req.method === 'POST') tuples.add(tuple);
    else tuples.delete(tuple);
    return send(res, 200, { subject, relation, object });
  }
  if (factsRoute === 'POST role_assignments') {
    const { user, role, resource_instance } = body as Record<string, string>;
    assignments.add(`${user}|${role}|${resource_instance ?? '__tenant:default'}`);
    return send(res, 200, { user, role });
  }
  if (facts?.startsWith('users/') && req.method === 'PUT') return send(res, 200, body);
  if (factsRoute === 'GET set_rules')
    return send(
      res,
      200,
      allowedVisitRule
        ? [{ user_set: '__autogen_user', resource_set: 'allowed_visit', permission: 'visit:read' }]
        : [],
    );
  if (factsRoute === 'POST set_rules' || factsRoute === 'DELETE set_rules') {
    allowedVisitRule = req.method === 'POST';
    return send(res, 200, req.method === 'POST' ? [body] : {});
  }
  send(res, 404, { error: `the mock does not serve ${route}` });
}

const port = Number(process.env['MOCK_PERMIT_PORT'] ?? '7768');
createServer((req, res) => {
  handle(req, res).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`mock Permit: ${req.method} ${req.url}: ${message}`);
    send(res, err instanceof NotCovered ? 400 : 500, { error: message });
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`Mock Permit listening on http://127.0.0.1:${port}`);
});
