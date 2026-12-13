import fp from 'fastify-plugin';

declare module 'fastify' {
  interface FastifyRequest {
    /** The key of the user who sent the request, set by `authenticate`. */
    user: string;
  }
}

/**
 * The blog post's mock authentication: the user is whoever the `user` header names, such as
 * `writer@permit-blog.app`. A real app takes the user from a verified token instead. A request
 * without the header gets 401 and never reaches the authorization hook.
 *
 * `fastify-plugin` makes the hook apply to the routes of the scope that registers the plugin, here
 * the private routes, instead of only to the plugin's own scope.
 */
export const authenticate = fp(
  (fastify) => {
    fastify.decorateRequest('user', '');
    fastify.addHook('onRequest', async (request, reply) => {
      const { user } = request.headers;
      const identity = (Array.isArray(user) ? user[0] : user)?.trim();
      if (!identity) return reply.code(401).send({ error: 'Unauthorized' });
      request.user = identity;
    });
  },
  { name: 'authenticate', fastify: '5.x' },
);
