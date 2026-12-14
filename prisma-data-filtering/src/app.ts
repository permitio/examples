import { fileURLToPath } from 'node:url';
import { PermitError as AccessDenied } from '@permitio/permit-prisma';
import express, { type ErrorRequestHandler, type Express, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthorizedDatabase } from '#src/db';
import { DEMO_USERS, findDemoUser } from '#src/demo-data';
import { HttpError } from '#src/errors';

const REQUESTS_PER_MINUTE = 300;

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

/**
 * The demo has no sign-in: the page sends the picked demo user's key in this header. A real app
 * takes the user from its session instead.
 */
export const USER_HEADER = 'x-demo-user';

/** A deal as the API answers it. `price` and `discount` are `null` where Permit masked them. */
export interface DealView {
  id: string;
  name: string;
  period: string;
  price: number | null;
  discount: number | null;
  account: string;
  region: string;
}

interface DealRow {
  id: string;
  name: string;
  period: string;
  price: number | null;
  discount: number | null;
  account: { name: string; region: { name: string } };
}

const INCLUDE_ACCOUNT = { account: { include: { region: true } } } as const;

function toView(deal: DealRow): DealView {
  return {
    id: deal.id,
    name: deal.name,
    period: deal.period,
    price: deal.price,
    discount: deal.discount,
    account: deal.account.name,
    region: deal.account.region.name,
  };
}

/** The demo user the request names. */
function userOf(req: Request): string {
  const key = req.get(USER_HEADER)?.trim() ?? '';
  if (findDemoUser(key) === undefined)
    throw new HttpError(400, `Send one of the demo users' keys in the ${USER_HEADER} header`);
  return key;
}

/** The Express app: the deals API under /api and the demo page from public/. */
export function createApp(database: AuthorizedDatabase): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; " +
        "form-action 'self'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  // Per client IP, in front of every route: the API reads Postgres and asks the PDP.
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: REQUESTS_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests' },
    }),
  );
  app.use(express.static(PUBLIC_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/users', (_req, res) => {
    res.json({ users: DEMO_USERS.map(({ key, title, summary }) => ({ key, title, summary })) });
  });

  // Data filtering returns only the deals the user may read; masking nulls the fields it may not.
  app.get('/api/deals', async (req, res) => {
    const deals = await database
      .$forUser(userOf(req))
      .deal.findMany({ include: INCLUDE_ACCOUNT, orderBy: { id: 'asc' } });
    res.json({ deals: deals.map(toView) });
  });

  // A deal the user may not read fails the check before the query runs (403).
  app.get('/api/deals/:id', async (req, res) => {
    const deal = await database
      .$forUser(userOf(req))
      .deal.findUnique({ where: { id: req.params.id }, include: INCLUDE_ACCOUNT });
    if (deal === null) throw new HttpError(404, 'No such deal');
    res.json({ deal: toView(deal) });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof AccessDenied) {
      res.status(403).json({ error: err.message });
      return;
    }
    console.error('Unexpected error:', err);
    res.status(500).json({ error: 'Internal error' });
  };
  app.use(onError);
  return app;
}
