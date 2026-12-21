import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type ErrorRequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Authenticator } from '#src/auth';
import { requireAuthentication } from '#src/authentication';
import type { AuthConfig } from '#src/config';
import { HttpError, PermitError } from '#src/errors';
import { activeUser } from '#src/http';
import type { AppPermit } from '#src/permit';
import boards from '#src/routes/boards';
import tasks from '#src/routes/tasks';
import type { Store } from '#src/store';

export interface AppDeps {
  auth: Authenticator;
  authConfig: AuthConfig;
  store: Store;
  permit: AppPermit;
  /** The built React client (`pnpm build`), served at `/`. */
  clientDir?: string;
}

const handleErrors: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  // express.json() marks a body it cannot parse with a 4xx status.
  const status = (err as { status?: unknown }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'The request body is not valid JSON' });
    return;
  }
  if (err instanceof PermitError) {
    console.error(err.message);
    res.status(502).json({ error: 'Permit did not answer; see the server log' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Internal error; see the server log' });
};

export function createApp(deps: AppDeps): express.Express {
  const { auth, authConfig, store, permit } = deps;
  const clientDir = deps.clientDir ?? resolve(import.meta.dirname, '..', 'dist');
  const app = express();
  app.disable('x-powered-by');

  // These routes need no sign-in.
  app.get('/healthcheck', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use(
    rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false }),
  );
  api.use(express.json({ limit: '10kb' }));

  // What the browser's Auth0 SDK needs. All of it is public.
  api.get('/config', (_req, res) => {
    res.json({
      auth0: {
        domain: authConfig.domain,
        clientId: authConfig.clientId,
        audience: authConfig.audience,
      },
    });
  });

  // Every route below needs a valid Auth0 access token.
  const v1 = express.Router();
  v1.use(requireAuthentication(auth, store, permit));
  v1.get('/users/me', (req, res) => {
    res.json(activeUser(req));
  });
  v1.use('/boards/:boardId/tasks', tasks(store, permit));
  v1.use('/boards', boards(store, permit));
  api.use('/v1', v1);
  api.use((_req, _res, next) => next(new HttpError(404, 'No such API route')));

  app.use('/api', api);

  if (existsSync(clientDir)) {
    const pages = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8' });
    app.use(pages, express.static(clientDir, { index: 'index.html' }));
  }
  app.use(handleErrors);
  return app;
}
