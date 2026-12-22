import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { PermitConnectionError } from 'permitio';
import { authenticate } from '#src/plugins/authentication';
import { withPermitMiddleware } from '#src/plugins/authorize';

type Hook = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

// Mock handlers: the example is about the hooks in front of them.
const mockPublic = async () => ({ hello: 'public' });
const mockPrivate = async () => ({ hello: 'private' });

/** The 4xx status Fastify gave the error, such as 400 for a body that is not JSON. */
function clientErrorStatus(error: unknown): number | undefined {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/**
 * The blog post's API. The reads are public; every write is a private route, behind the
 * authentication plugin and then the authorization hook. Tests pass their own `authorize` hook and
 * turn the logger off.
 */
export function buildApp(
  authorize: Hook = withPermitMiddleware,
  options: FastifyServerOptions = { logger: true },
): FastifyInstance {
  const server = Fastify(options);

  server.setErrorHandler((error, request, reply) => {
    // No answer from the PDP, or an error answer (its subclass PermitPDPStatusError).
    if (error instanceof PermitConnectionError) {
      request.log.error({ err: error }, 'the PDP did not answer');
      return reply.code(502).send({ error: 'The authorization service did not answer' });
    }
    // A client error, such as a body that is not JSON, keeps Fastify's own answer.
    if (clientErrorStatus(error) !== undefined) throw error;
    request.log.error({ err: error }, 'request failed');
    return reply.code(500).send({ error: 'Internal error' });
  });

  // Scoped private routes
  server.register(async (fastify) => {
    // Mock authentication
    fastify.register(authenticate);

    // Add authorization middleware
    fastify.addHook('preHandler', authorize);

    fastify.post('/post', mockPrivate);
    fastify.put('/post', mockPrivate);
    fastify.delete('/post', mockPrivate);
    fastify.post('/comment', mockPrivate);
    fastify.put('/comment', mockPrivate);
    fastify.delete('/comment', mockPrivate);
    fastify.post('/author', mockPrivate);
    fastify.put('/author', mockPrivate);
    fastify.delete('/author', mockPrivate);
  });

  // Scoped public routes
  server.register(async (fastify) => {
    fastify.get('/post', mockPublic);
    fastify.get('/comment', mockPublic);
    fastify.get('/author', mockPublic);
  });

  return server;
}
