import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { memberRows } from '#src/dashboard';
import type { DeliveryLog } from '#src/deliveries';
import { PermitCallError, type PermitClient } from '#src/permit';
import { ACTIONS, RESOURCE_KEY } from '#src/policy';
import { type StytchClient, StytchError } from '#src/stytch';
import { EventError, handleEvent, parseEvent, SignatureError, verifySignature } from '#src/webhook';

export interface AppDeps {
  permit: PermitClient;
  stytch: StytchClient;
  webhookSecret: string;
  deliveries: DeliveryLog;
}

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

/** Requests per minute from one IP address. Each webhook calls Stytch and Permit a few times. */
const REQUESTS_PER_MINUTE = 300;

function baseApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; " +
        "form-action 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: REQUESTS_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests' },
    }),
  );
  return app;
}

/** Answers a Stytch or Permit failure with 502, and anything unexpected with 500. */
const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  if (err instanceof PermitCallError || err instanceof StytchError) {
    console.error(err.message);
    res.status(502).json({ error: err.message });
    return;
  }
  // Express's body parser marks a body it can't read (too large, bad encoding) with a 4xx.
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'The app could not read the request body' });
    return;
  }
  console.error('Unexpected error:', err);
  res.status(500).json({ error: 'Internal error' });
};

/**
 * The app Stytch's webhooks reach: `POST /webhooks/stytch`, and `GET /healthy`. Expose only this
 * one to the internet (or to Stytch through a tunnel such as ngrok).
 */
export function createWebhookApp({ permit, stytch, webhookSecret, deliveries }: AppDeps): Express {
  const app = baseApp();

  app.get('/healthy', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // The raw body: the signature covers the exact bytes Stytch sent, not a re-serialized object.
  app.post(
    '/webhooks/stytch',
    express.raw({ type: '*/*', limit: '256kb' }),
    async (req, res, next) => {
      const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      // What the dashboard shows of a delivery that fails before its event is read. An unsigned
      // request's body is never shown: anyone can send one.
      let type = 'unsigned';
      let subject = '';
      try {
        const body = verifySignature(webhookSecret, raw, req.headers);
        type = 'unreadable';
        const event = parseEvent(body);
        type = event.type;
        subject = event.id;
        const outcome = await handleEvent({ permit, stytch }, event);
        console.info(`${event.type} ${event.id}: ${outcome}`);
        deliveries.add({ type, subject, outcome, ok: true });
        res.json({ event: event.eventId, outcome });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        deliveries.add({ type, subject, outcome: message, ok: false });
        if (err instanceof SignatureError) {
          console.warn(message);
          res.status(401).json({ error: message });
          return;
        }
        if (err instanceof EventError) {
          console.warn(message);
          res.status(400).json({ error: message });
          return;
        }
        // Stytch retries a delivery that fails: a Stytch or Permit outage is answered with a 5xx.
        next(err);
      }
    },
  );

  app.use(onError);
  return app;
}

/**
 * The dashboard: what the webhooks did, and what Permit now lets each member do. It lists your
 * members, so keep its port private (Docker Compose publishes it on 127.0.0.1 only).
 */
export function createDashboardApp({ permit, deliveries }: AppDeps): Express {
  const app = baseApp();
  app.use(express.static(PUBLIC_DIR));

  app.get('/api/deliveries', (_req, res) => {
    res.json(deliveries.list());
  });

  app.get('/api/members', async (_req, res) => {
    res.json({ resource: RESOURCE_KEY, actions: ACTIONS, members: await memberRows(permit) });
  });

  app.use(onError);
  return app;
}
