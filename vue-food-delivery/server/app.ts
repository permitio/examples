import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { abilitiesHandler } from '#server/abilities';
import { HttpError } from '#server/errors';
import { mealRoutes } from '#server/meals';
import { orderRoutes } from '#server/orders';
import type { PermitClient } from '#server/permit';
import type { Store } from '#server/store';

export interface AppOptions {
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

export function createApp({ permit, store, staticDir }: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use(express.json({ limit: '32kb' }));
  api.post('/abilities', abilitiesHandler(permit));
  api.use(mealRoutes(permit, store));
  api.use(orderRoutes(permit, store));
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
