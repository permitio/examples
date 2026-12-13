import type { Request, RequestHandler } from 'express';
import type { IResource, Permit } from 'permitio';
import { TENANT } from '#shared/demo';
import { badRequest, HttpError } from '#server/errors';
import type { PermitClient } from '#server/permit';
import { parseUserKey } from '#server/validate';

/** permitio does not export this one by name. */
type CheckQuery = Parameters<Permit['bulkCheck']>[0][number];

const MAX_CHECKS = 100;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Who is asking. The app has no sign-in: the header's user switcher sends the current user as the
 * `user-id` header, as the original demo did with the Clerk user's id. In a real app, take the user
 * from your session instead.
 */
export function callerOf(req: Request): string {
  return parseUserKey(req.header('user-id'), 'user-id header');
}

/** One entry of permit-fe-sdk's bulk request. `resource` is `Type:key` for an instance. */
function resourceOf(entry: unknown): { action: string; resource: IResource } {
  if (!isRecord(entry) || typeof entry['action'] !== 'string' || entry['action'] === '') {
    throw badRequest('Each check needs an action and a resource.');
  }
  const { action, resource } = entry;
  if (typeof resource !== 'string' || resource === '') {
    throw badRequest('Each check needs an action and a resource.');
  }
  const [type = resource, key] = resource.split(':', 2);
  return { action, resource: { type, ...(key === undefined ? {} : { key }), tenant: TENANT } };
}

/** Builds the checks for one bulk request: `?user=<key>` and a body of `resourcesAndActions`. */
export function bulkQueries(user: unknown, body: unknown): CheckQuery[] {
  const key = parseUserKey(user);
  const entries = isRecord(body) ? body['resourcesAndActions'] : undefined;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_CHECKS) {
    throw badRequest(`Send 1 to ${MAX_CHECKS} checks in resourcesAndActions.`);
  }
  return entries.map((entry) => ({ user: key, ...resourceOf(entry) }));
}

/**
 * The endpoint permit-fe-sdk's `loadLocalStateBulk()` calls (its `backendUrl`). It asks the PDP
 * about every action and resource instance the UI shows or hides, in one round trip. Its answer,
 * `permittedList`, has one boolean per check, in the order of the request. The UI then decides from
 * those answers without calling the server again.
 *
 * It answers for any user the request names, because the demo has no sign-in. In a real app, take
 * the user from the session and ignore the `user` parameter.
 */
export function permissionsHandler(permit: PermitClient): RequestHandler {
  return async (req, res) => {
    const queries = bulkQueries(req.query['user'], req.body);
    let permittedList: boolean[];
    try {
      // Permit check: every UI check for this user, in one bulk call to the PDP.
      permittedList = await permit.bulkCheck(queries);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`Permit could not run ${queries.length} checks for the UI: ${reason}`);
      throw new HttpError(502, 'Permit could not check what this user may do.');
    }
    res.json({ permittedList });
  };
}
