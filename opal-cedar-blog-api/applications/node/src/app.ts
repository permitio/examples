import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AgentError, buildAuthorizationRequest, isAuthorized } from '#src/authorization';

export interface AppOptions {
  /** Base URL of the Cedar agent, such as `http://opal_client:8180`. */
  agentUrl: string;
  fetchFn?: typeof fetch;
}

/** Per client IP. The page's "Run every combination" sends 16 requests. */
export const REQUESTS_PER_MINUTE = 300;

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

function agentUnavailable(res: Response, err: unknown) {
  console.error(err instanceof Error ? err.message : err);
  res.status(503).send('Authorization service unavailable');
}

export function createApp({ agentUrl, fetchFn = fetch }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  });
  // In front of every route: each API request asks the Cedar agent.
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: REQUESTS_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: 'Too many requests',
    }),
  );
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(PUBLIC_DIR));

  // Generic authorization middleware: the enforcement point. It asks the Cedar agent (the decision
  // point) and lets the route run only on Allow.
  const authorization = async (req: Request, res: Response, next: NextFunction) => {
    const user = req.header('user');
    if (user === undefined || user === '') {
      res.status(401).send('Missing user header');
      return;
    }
    const request = buildAuthorizationRequest(user, req.method, req.path, req.body);
    let decision;
    try {
      decision = await isAuthorized(agentUrl, request, fetchFn);
    } catch (err) {
      if (err instanceof AgentError) {
        agentUnavailable(res, err);
        return;
      }
      throw err;
    }
    if (decision !== 'Allow') {
      res.status(403).send('Access Denied');
      return;
    }
    next();
  };

  // Mock routes
  app.get('/article', authorization, (_req, res) => {
    res.send(['article1', 'article2', 'article3']);
  });
  app.post('/article/:id', authorization, (_req, res) => {
    res.send('Article created');
  });
  app.put('/article/:id', authorization, (_req, res) => {
    res.send('Article updated');
  });
  app.delete('/article/:id', authorization, (_req, res) => {
    res.send('Article deleted');
  });

  // The policies OPAL has loaded into the Cedar agent, for the page to show.
  app.get('/policies', async (_req, res) => {
    let response: globalThis.Response;
    try {
      response = await fetchFn(new URL('/v1/policies', agentUrl), {
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      agentUnavailable(res, err);
      return;
    }
    if (!response.ok) {
      agentUnavailable(res, new AgentError(`Cedar agent answered ${response.status}`));
      return;
    }
    const policies = (await response.json()) as Array<{ id: string; content: string }>;
    res.send(policies.map(({ id, content }) => ({ id, content })));
  });

  return app;
}
