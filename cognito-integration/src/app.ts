import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AuthError, authenticate, type TokenVerifiers } from '#src/auth';
import type { CognitoConfig } from '#src/config';
import { allowedActions, mayDo, PermitError, type PermitClient, syncUser } from '#src/permit';
import { isAction } from '#src/policy';

export interface AppDeps {
  verifiers: TokenVerifiers;
  permit: PermitClient;
  cognito: Pick<CognitoConfig, 'domain' | 'clientId'>;
}

const REQUESTS_PER_MINUTE = 300;

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

export function createApp({ verifiers, permit, cognito }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    // The page talks only to this app and to the user pool's domain (the token exchange).
    res.set({
      'Content-Security-Policy':
        `default-src 'self'; connect-src 'self' ${cognito.domain}; ` +
        "img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  // Per client IP, in front of every route: each API call verifies a token and asks Permit.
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

  // What the page needs to send the user to Cognito's login page. Neither value is a secret.
  app.get('/api/config', (_req, res) => {
    res.json({ cognitoDomain: cognito.domain, clientId: cognito.clientId });
  });

  // Called once after sign-in, with the ID token: creates or updates the user in Permit.
  app.post('/api/sync', async (req, res) => {
    const payload = await authenticate(verifiers.id, req.headers.authorization);
    const email = typeof payload['email'] === 'string' ? payload['email'] : undefined;
    res.json(await syncUser(permit, { key: payload.sub, email }));
  });

  // Which actions Permit lets the signed-in user take, so the page can show it.
  app.get('/api/permissions', async (req, res) => {
    const payload = await authenticate(verifiers.access, req.headers.authorization);
    res.json({ user: payload.sub, allowed: await allowedActions(permit, payload.sub) });
  });

  // The protected actions: 200 when Permit allows the action, 403 when it denies it.
  app.post('/api/hello/:action', async (req, res) => {
    const { action } = req.params;
    if (!isAction(action)) {
      res.status(404).json({ error: `Unknown action ${action}: use say or wave` });
      return;
    }
    const payload = await authenticate(verifiers.access, req.headers.authorization);
    if (await mayDo(permit, payload.sub, action)) {
      res.json({ action, allowed: true, message: `Permitted to ${action} hello` });
    } else {
      res.status(403).json({ action, allowed: false, error: `Not permitted to ${action} hello` });
    }
  });

  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    if (err instanceof AuthError) {
      if (err.status === 502) console.error(err.message);
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof PermitError) {
      console.error(err.message);
      res.status(502).json({ error: err.message });
      return;
    }
    console.error('Unexpected error:', err);
    res.status(500).json({ error: 'Internal error' });
  };
  app.use(onError);
  return app;
}
