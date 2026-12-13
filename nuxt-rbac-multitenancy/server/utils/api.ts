import { createError, getHeader, type H3Event } from 'h3';
import { PermitApiError } from 'permitio';
import { isCity, type City } from '#shared/types';
import { permit } from '#server/utils/permit';
import { parseUserKey } from '#server/utils/validate';

/**
 * Who is asking, and in which city. The app has no sign-in: the user switcher in the sidebar sends
 * the current user and city as the `user` and `city` headers. In production, take the user from
 * your session instead.
 */
export interface Caller {
  user: string;
  tenant: City;
}

declare module 'h3' {
  interface H3EventContext {
    /** Set by the check-role middleware once Permit has allowed the request. */
    caller?: Caller;
  }
}

export function callerOf(event: H3Event): Caller {
  const user = parseUserKey(getHeader(event, 'user'));
  const city = getHeader(event, 'city');
  if (!isCity(city)) throw createError({ statusCode: 400, message: `Unknown city: ${city ?? ''}` });
  return { user, tenant: city };
}

/** The caller the check-role middleware allowed. */
export function allowedCaller(event: H3Event): Caller {
  const { caller } = event.context;
  if (caller === undefined) {
    throw new Error(`${event.method} ${event.path} ran without the check-role middleware`);
  }
  return caller;
}

/** The HTTP status of a failed Permit API call, when Permit answered. */
export function permitStatus(error: unknown): number | undefined {
  return error instanceof PermitApiError ? error.response?.status : undefined;
}

/** Logs a failed call to Permit and turns it into a 502 that names the operation. */
function permitFailure(operation: string, error: unknown): Error {
  const status = permitStatus(error);
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`Permit could not ${operation}: ${reason}`);
  const answered = status === undefined ? '' : ` (Permit answered ${status})`;
  return createError({ statusCode: 502, message: `Permit could not ${operation}${answered}.` });
}

/**
 * Asks Permit (the PDP) whether `user` may do `action` on resources of type `type` in `tenant`.
 * Roles are granted per tenant, so the same user gets different answers in different cities.
 */
export async function isAllowed(
  user: string,
  action: string,
  type: string,
  tenant: City,
): Promise<boolean> {
  try {
    return await permit.check(user, action, { type, tenant });
  } catch (error) {
    throw permitFailure(`check ${action} on ${type}`, error);
  }
}

/**
 * Runs a Permit write that may already be done: `doneStatus` is the answer that means so, 409
 * ("already exists") for an assign, 404 ("not found") for an unassign.
 */
export async function permitWriteOnce(
  operation: string,
  write: () => Promise<unknown>,
  doneStatus: 404 | 409,
): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (permitStatus(error) !== doneStatus) throw permitFailure(operation, error);
  }
}

/** Runs a write to Permit's API; a failure becomes a 502 that names the operation. */
export async function permitWrite<T>(operation: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    throw permitFailure(operation, error);
  }
}
