import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { HttpError, PermitError } from '#src/lib/errors';
import authRoutes from '#src/routes/authRoutes';
import companyRoutes from '#src/routes/companyRoutes';
import ticketRoutes from '#src/routes/ticketRoutes';

const REQUESTS_PER_MINUTE = 300;

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

/** The Express app: the support desk API under /api and the demo page from public/. */
export function createApp(): Express {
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
  // Per client IP, in front of every route: the API reads MongoDB and asks Permit.
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: REQUESTS_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests' },
    }),
  );
  app.use(express.json({ limit: '32kb' }));
  app.use(express.static(PUBLIC_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api/auth', authRoutes);
  app.use('/api/companies', companyRoutes);
  app.use('/api/tickets', ticketRoutes);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof PermitError) {
      console.error(err.message);
      res.status(502).json({ error: err.message });
      return;
    }
    if (err instanceof mongoose.Error.ValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'The request body is not valid JSON' });
      return;
    }
    console.error('Unexpected error:', err);
    res.status(500).json({ error: 'Internal error' });
  };
  app.use(onError);
  return app;
}
