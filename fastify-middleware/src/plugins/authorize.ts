import type { FastifyReply, FastifyRequest } from 'fastify';
import { Permit } from 'permitio';
import { loadPermitConfig } from '#src/config';

/** The part of the Permit client the hook uses. Tests pass one that records or fails. */
export type PermitChecker = Pick<Permit, 'check'>;

/** The request body as resource attributes: a JSON object, or none. */
function attributesOf(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

/**
 * The blog post's authorization middleware, as a `preHandler` hook. It asks Permit whether the user
 * may take the request's method (lowercased) as an action on the resource the route names, with the
 * request body as the resource's attributes. A denial is a 403 and the handler never runs. A PDP
 * that cannot answer throws, and the app's error handler answers 502.
 *
 * Example: a writer's `POST /post` with `{"published": false}` asks for `post` on an unpublished
 * post.
 */
export function createPermitMiddleware(permit: PermitChecker) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const action = req.method.toLowerCase();
    // The route's path, such as `/post`, without the query string: its first part is the type.
    const type = req.routeOptions.url?.split('/')[1] ?? '';
    // Permit check: the user, the action and the resource with its attributes (permit.check).
    const allowed = await permit.check(req.user, action, {
      type,
      attributes: attributesOf(req.body),
    });
    if (!allowed) return reply.code(403).send({ error: 'Forbidden' });
  };
}

const config = loadPermitConfig();

/** Checks go to the PDP at PERMIT_PDP_URL: the local PDP container. */
export const permit = new Permit({ token: config.apiKey, pdp: config.pdpUrl });

export const withPermitMiddleware = createPermitMiddleware(permit);
