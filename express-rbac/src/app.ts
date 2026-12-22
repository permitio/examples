import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { PermitConnectionError } from 'permitio';
import demo from '#src/demo';
import authentication from '#src/middleware/authentication';
import defaultAuthorization from '#src/middleware/authorization';

const mockPrivate: RequestHandler = (_req, res) => {
  res.json({ hello: 'Authenticated' });
};
const mockPublic: RequestHandler = (_req, res) => {
  res.json({ hello: 'public' });
};

/** A status the error carries, such as express.json()'s 400 for a body that is not JSON. */
function statusOf(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const clientError = statusOf(err);
  if (clientError !== undefined) {
    res.sendStatus(clientError);
    return;
  }
  // No answer from the PDP, or an error answer (its subclass PermitPDPStatusError).
  const pdpDown = err instanceof PermitConnectionError;
  console.error(`${req.method} ${req.path}: ${err instanceof Error ? err.message : String(err)}`);
  res.status(pdpDown ? 502 : 500).json({
    error: pdpDown ? 'The authorization service did not answer' : 'Internal error',
  });
};

/**
 * The blog post's API: the reads are public, and every write goes through `authentication` and then
 * `authorization`. The handlers are mocks. The demo page and its token endpoint come after it.
 */
export function createApp(authorization: RequestHandler = defaultAuthorization) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/post', mockPublic);
  app.get('/post/:id', mockPublic);
  app.post('/post', authentication, authorization, mockPrivate);
  app.put('/post/:id', authentication, authorization, mockPrivate);
  app.delete('/post/:id', authentication, authorization, mockPrivate);

  app.get('/author', mockPublic);
  app.get('/author/:id', mockPublic);
  app.post('/author', authentication, authorization, mockPrivate);
  app.put('/author/:id', authentication, authorization, mockPrivate);
  app.delete('/author/:id', authentication, authorization, mockPrivate);

  app.get('/comment', mockPublic);
  app.get('/comment/:id', mockPublic);
  app.post('/comment', authentication, authorization, mockPrivate);
  app.put('/comment/:id', authentication, authorization, mockPrivate);
  app.delete('/comment/:id', authentication, authorization, mockPrivate);

  app.use(demo);
  app.use(errorHandler);
  return app;
}

const app = createApp();

export default app;
