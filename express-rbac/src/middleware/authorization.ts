import type { RequestHandler } from 'express';
import { Permit } from 'permitio';
import { loadPermitConfig } from '#src/config';

/** The part of the Permit client the middleware uses. Tests pass one that points elsewhere. */
export type PermitChecker = Pick<Permit, 'check'>;

/** The request body as resource attributes: a JSON object, or none. */
function attributesOf(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

/**
 * The blog post's authorization middleware. It asks Permit whether the signed-in user may take the
 * request's method (lowercased) as an action on the resource the path names: `PUT /post/1` checks
 * `put` on the `post` instance `1`, with the request body as the resource's attributes. It runs
 * after `authentication`. A denial is a 403; a PDP that cannot answer is an error, which the app's
 * error handler turns into a 502.
 */
export function createAuthorization(permit: PermitChecker): RequestHandler {
  return async (req, res, next) => {
    const username = req.user?.username;
    if (username === undefined) {
      res.sendStatus(401);
      return;
    }
    const action = req.method.toLowerCase();
    const [, type = '', key] = req.path.split('/');
    // Permit check: the user, the action and the resource with its attributes (permit.check).
    const allowed = await permit.check(username, action, {
      type,
      ...(key ? { key } : {}),
      attributes: attributesOf(req.body),
    });
    if (!allowed) {
      res.sendStatus(403);
      return;
    }
    next();
  };
}

const config = loadPermitConfig();

/** Checks go to the PDP at PERMIT_PDP_URL: the local PDP container. */
export const permit = new Permit({ token: config.apiKey, pdp: config.pdpUrl });

const authorization = createAuthorization(permit);

export default authorization;
