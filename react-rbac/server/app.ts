// The permission service from the blog post: the browser asks it, and it asks Permit's PDP. It
// holds the Permit API key, which must never reach the browser.
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import type { Permit } from 'permitio';
import { TENANT } from '#app/permissions';

/** The parts of the SDK client the service uses, so tests can pass a fake. */
export type PermitClient = Pick<Permit, 'check' | 'bulkCheck'>;

export interface ServiceOptions {
  permit: PermitClient;
  /** The app's origin (`http://localhost:3000`), the only one CORS lets call the service. */
  appOrigin: string;
}

/** The most checks one `POST /bulk` may ask: the dashboard sends 18. */
export const MAX_BULK_CHECKS = 50;
const MAX_KEY_LENGTH = 256;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function key(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > MAX_KEY_LENGTH) {
    throw new HttpError(400, `${name} must be a non-empty string of at most ${MAX_KEY_LENGTH}.`);
  }
  return value;
}

type Attributes = Record<string, unknown>;

function attributes(value: unknown): Attributes {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, 'resourceAttributes must be an object.');
  }
  return value as Attributes;
}

interface BulkItem {
  action: string;
  resource: string;
  resourceAttributes: Attributes;
}

function bulkItems(value: unknown): BulkItem[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BULK_CHECKS) {
    throw new HttpError(400, `resourcesAndActions must list 1 to ${MAX_BULK_CHECKS} checks.`);
  }
  return value.map((item: unknown, index) => {
    const fields = (typeof item === 'object' && item !== null ? item : {}) as Attributes;
    return {
      action: key(fields['action'], `resourcesAndActions[${index}].action`),
      resource: key(fields['resource'], `resourcesAndActions[${index}].resource`),
      resourceAttributes: attributes(fields['resourceAttributes']),
    };
  });
}

/** Runs a Permit call; a failure (PDP down, bad key) becomes a 502 that says what was asked. */
async function askPermit<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Permit could not check ${what}: ${reason}`);
    throw new HttpError(502, `Permit could not check ${what}.`);
  }
}

/** Lets the app's origin call the service from the browser, and no other origin. */
function cors(appOrigin: string): RequestHandler {
  return (req, res, next) => {
    res.header('Access-Control-Allow-Origin', appOrigin);
    res.header('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.header('Access-Control-Allow-Methods', 'GET, POST');
      res.header('Access-Control-Allow-Headers', 'Content-Type');
      res.header('Access-Control-Max-Age', '600');
      res.sendStatus(204);
      return;
    }
    next();
  };
}

const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  // express.json() rejects a malformed or oversized body with a 4xx error of its own.
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'The request body is not valid JSON.' });
    return;
  }
  console.error(error);
  res.status(500).json({ error: 'Internal server error' });
};

export function createService({ permit, appOrigin }: ServiceOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors(appOrigin));
  app.use(express.json({ limit: '32kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // GET /?user=jane.doe@taskflow.com&action=update&resource=projects -> { "permitted": true }
  app.get('/', async (req, res) => {
    const user = key(req.query['user'], 'user');
    const action = key(req.query['action'], 'action');
    const resource = key(req.query['resource'], 'resource');
    // Permit check: may this user do `action` on `resource`, given their role in the tenant?
    const permitted = await askPermit(`${action} on ${resource} for ${user}`, () =>
      permit.check(user, action, { type: resource, tenant: TENANT }),
    );
    res.json({ permitted });
  });

  // POST /bulk { user, resourcesAndActions: [{ action, resource, resourceAttributes? }] }
  // -> one boolean per check, in the order asked.
  app.post('/bulk', async (req, res) => {
    const body = (req.body ?? {}) as Attributes;
    const user = key(body['user'], 'user');
    const items = bulkItems(body['resourcesAndActions']);
    // Permit check: every check in one request to the PDP, answered in the same order.
    const decisions = await askPermit(`${items.length} checks for ${user}`, () =>
      permit.bulkCheck(
        items.map(({ action, resource, resourceAttributes }) => ({
          user,
          action,
          resource: { type: resource, tenant: TENANT, attributes: resourceAttributes },
        })),
      ),
    );
    res.json(decisions);
  });

  app.use((req, res) => {
    res.status(404).json({ error: `No route ${req.method} ${req.path}` });
  });
  app.use(errorHandler);
  return app;
}
