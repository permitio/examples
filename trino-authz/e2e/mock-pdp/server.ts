/**
 * A test-only stand-in for the Permit PDP and the two Permit API routes the app calls, so the
 * visual smoke test runs in CI without a Permit account. Trino's OPA plugin asks it the same
 * /trino/* questions it asks the real PDP, and it answers from personas.json, which holds the
 * decisions that setup's policy (src/setup/policy.ts) and trino-authz.yaml give each user.
 *
 * Only e2e/compose.ci.yml runs it (node server.ts, no dependencies). docker-compose.yml, which
 * users run, keeps the real PDP.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

export interface RoleDecisions {
  /** Permit resource key to the actions the role has on it. */
  allow: Record<string, string[]>;
  /** Permit table resource key to the row filter expressions the role gets. */
  rowFilters: Record<string, string[]>;
  /** Permit table resource key to column name to the mask expression the role gets. */
  columnMasks: Record<string, Record<string, string>>;
}

export interface Persona {
  key: string;
  first_name: string;
  last_name: string;
  email: string;
  role: string | null;
}

export interface Fixture {
  users: Persona[];
  roles: Record<string, RoleDecisions>;
}

interface TableRef {
  catalogName: string;
  schemaName: string;
  tableName: string;
}

interface OpaResource {
  catalog?: { name: string };
  schema?: { catalogName: string; schemaName: string };
  table?: TableRef;
}

interface OpaInput {
  context: { identity: { user: string } };
  action: {
    operation: string;
    resource?: OpaResource;
    filterResources?: { column?: TableRef & { columnName: string } }[];
  };
}

export interface Answer {
  status: number;
  body: unknown;
}

const NO_DECISIONS: RoleDecisions = { allow: {}, rowFilters: {}, columnMasks: {} };

const tableKey = (table: TableRef) =>
  `trino_table_${table.catalogName}_${table.schemaName}_${table.tableName}`;

/**
 * The Permit resource a Trino request is about, named as `permit env apply trino` and setup name
 * them. Null for a resource kind this example's policy has no resource for.
 */
export function permitResource(resource: OpaResource | undefined): string | null {
  if (resource === undefined) return 'trino_sys';
  if (resource.catalog) return `trino_catalog_${resource.catalog.name}`;
  if (resource.schema) {
    return `trino_schema_${resource.schema.catalogName}_${resource.schema.schemaName}`;
  }
  if (resource.table) return tableKey(resource.table);
  return null;
}

function decisionsFor(fixture: Fixture, user: string): RoleDecisions {
  const role = fixture.users.find((persona) => persona.key === user)?.role;
  return (role && fixture.roles[role]) || NO_DECISIONS;
}

/** The answer to one of the PDP's /trino/* routes, as Trino's OPA plugin expects it. */
export function answerTrino(fixture: Fixture, path: string, input: OpaInput): Answer {
  const decisions = decisionsFor(fixture, input.context.identity.user);
  const { operation, resource, filterResources = [] } = input.action;
  switch (path) {
    case '/trino/allowed': {
      const key = permitResource(resource);
      const allowed = key !== null && (decisions.allow[key] ?? []).includes(operation);
      return { status: 200, body: { result: allowed } };
    }
    case '/trino/row-filter': {
      const filters = resource?.table ? (decisions.rowFilters[tableKey(resource.table)] ?? []) : [];
      return { status: 200, body: { result: filters.map((expression) => ({ expression })) } };
    }
    case '/trino/batch-column-masking': {
      const masks = filterResources.flatMap(({ column }, index) => {
        const expression = column && decisions.columnMasks[tableKey(column)]?.[column.columnName];
        return expression ? [{ index, viewExpression: { expression } }] : [];
      });
      return { status: 200, body: { result: masks } };
    }
    default:
      return { status: 404, body: { detail: `No such PDP route: ${path}` } };
  }
}

/** The answer to the Permit API calls the app's /api/users route makes through the SDK. */
export function answerPermitApi(fixture: Fixture, path: string): Answer {
  if (path === '/v2/api-key/scope') {
    return {
      status: 200,
      body: { organization_id: 'mock-org', project_id: 'mock-project', environment_id: 'mock-env' },
    };
  }
  if (/^\/v2\/facts\/[^/]+\/[^/]+\/users$/.test(path)) {
    const data = fixture.users.map(({ role, ...user }) => ({
      ...user,
      roles: role === null ? [] : [{ role, tenant: 'default' }],
    }));
    return { status: 200, body: { data, total_count: data.length, page_count: 1 } };
  }
  return { status: 404, body: { detail: `No such Permit API route: ${path}` } };
}

async function readBody(request: AsyncIterable<Buffer>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function serve(fixture: Fixture, port: number) {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://mock').pathname;
    const reply = ({ status, body }: Answer) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (path === '/healthy' || path === '/ready') return reply({ status: 200, body: {} });
    if (request.method === 'GET') {
      const answer = answerPermitApi(fixture, path);
      console.log(`GET ${path} -> ${answer.status}`);
      return reply(answer);
    }
    readBody(request)
      .then((text) => {
        const { input } = JSON.parse(text) as { input: OpaInput };
        const answer = answerTrino(fixture, path, input);
        const { operation, resource, filterResources } = input.action;
        const target = filterResources
          ? `${filterResources.length} columns`
          : (permitResource(resource) ?? JSON.stringify(resource));
        const result = JSON.stringify((answer.body as { result?: unknown }).result);
        console.log(`${path} ${input.context.identity.user} ${operation} ${target} -> ${result}`);
        reply(answer);
      })
      .catch((error: unknown) => {
        console.error(`Could not answer ${path}:`, error);
        reply({ status: 400, body: { detail: String(error) } });
      });
  });
  server.listen(port, () => console.log(`Mock PDP listening on port ${port}`));
}

if (import.meta.main) {
  const fixturePath = new URL('personas.json', import.meta.url);
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture;
  serve(fixture, Number(process.env['PORT'] ?? 7000));
}
