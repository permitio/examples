import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { HttpError } from '#backend/errors';
import { mealRoutes } from '#backend/meals';
import { orderRoutes } from '#backend/orders';
import { verifyIdToken, type IdTokenVerifier } from '#backend/middleware/authentication';
import type { PermitClient } from '#backend/middleware/permissions/permit';
import type { Store } from '#backend/store';

export interface AppOptions {
  /** Verifies the Firebase ID token each API request carries. */
  auth: IdTokenVerifier;
  permit: PermitClient;
  store: Store;
  /** The built Vue app (`pnpm build` writes it to dist/). Without it, the server serves the API. */
  staticDir?: string;
}

/** Answers every error as `{ success: false, message }`, with the error's status. */
const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ success: false, message: error.message });
    return;
  }
  // express.json() rejects a malformed or oversized body with a 4xx error of its own.
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ success: false, message: 'The request body is not valid JSON.' });
    return;
  }
  console.error(error);
  res.status(500).json({ success: false, message: 'Internal server error' });
};

export function createApp({ auth, permit, store, staticDir }: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use(express.json({ limit: '32kb' }));
  // Every API request needs a signed-in user; each route then asks Permit about that user.
  api.use(verifyIdToken(auth));
  api.use(mealRoutes(store, permit));
  api.use(orderRoutes(store, permit));
  api.use((req, res) => {
    res.status(404).json({ success: false, message: `No API route ${req.method} ${req.path}` });
  });
  app.use('/api', api);

  if (staticDir !== undefined) {
    // Read once at startup, so requests that fall through to the Vue router never touch the disk.
    const indexHtml = readFileSync(join(staticDir, 'index.html'), 'utf8');
    app.use(express.static(staticDir));
    // The Vue router owns every other path (/customer, /vendor, ...).
    app.get('/{*path}', (_req, res) => res.type('html').send(indexHtml));
  }

  app.use(errorHandler);
  return app;
}
