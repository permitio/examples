import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import { categoryRoutes } from '#server/categories';
import { documentRoutes } from '#server/documents';
import { HttpError } from '#server/errors';
import { permissionsHandler } from '#server/permissions';
import type { PermitClient, WaitOptions } from '#server/permit';
import type { Store } from '#server/store';

export interface AppOptions {
  permit: PermitClient;
  store: Store;
  /** Serves the React app: the built files, or Vite's dev server in dev mode. */
  client?: RequestHandler;
  /** How long the API waits for the PDP to see a write (tests make it short). */
  wait?: WaitOptions;
}

/** Answers every error as `{ error }`, with the error's status. */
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

export function createApp({ permit, store, client, wait }: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '32kb' }));
  api.post('/permissions', permissionsHandler(permit));
  api.use('/categories', categoryRoutes(permit, store, wait));
  api.use('/documents', documentRoutes(permit, store));
  api.use((req, res) => {
    res.status(404).json({ error: `No API route ${req.method} ${req.path}` });
  });
  app.use('/api', api);

  if (client !== undefined) app.use(client);
  app.use(errorHandler);
  return app;
}

/**
 * Serves the built React app from `dir`, and its index.html for every other GET, where the React
 * router takes over (/categories/finance, ...).
 */
export function builtClient(dir: string): RequestHandler {
  // Read once at startup, so requests that fall through to the router never touch the disk.
  const indexHtml = readFileSync(join(dir, 'index.html'), 'utf8');
  const router = express.Router();
  router.use((_req, res, next) => {
    // Radix's dialog adds a <style> element while it is open (to lock the page's scroll), so
    // styles may be inline; scripts may not.
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    next();
  }, express.static(dir));
  router.get('/{*path}', (_req, res) => res.type('html').send(indexHtml));
  return router;
}
