import type { RequestHandler } from 'express';
import type { Authenticator } from '#src/auth';
import { HttpError, describeError, permitCall } from '#src/errors';
import type { AppPermit } from '#src/permit';
import { createBoard } from '#src/routes/boards';
import type { Store, User } from '#src/store';

export const FIRST_LIST_TITLE = 'My First Todo List';

function bearerToken(header: string | undefined): string | undefined {
  const match = /^Bearer ([^\s]+)$/.exec(header ?? '');
  return match?.[1];
}

/**
 * Requires a valid Auth0 access token on every request, and sets `req.activeUser`. A user's first
 * request onboards them: the app saves their profile from Auth0, syncs them to Permit (the Auth0
 * user ID is their Permit key) and creates their first list, with them as its admin.
 */
export function requireAuthentication(
  auth: Authenticator,
  store: Store,
  permit: AppPermit,
): RequestHandler {
  // The browser sends a few requests at once after sign-in: they share one onboarding.
  const onboarding = new Map<string, Promise<User>>();

  async function onboard(key: string, token: string): Promise<User> {
    let profile;
    try {
      profile = await auth.profile(token);
    } catch (err) {
      throw new HttpError(502, `Could not read your profile from Auth0: ${describeError(err)}`);
    }
    const user: User = { key, ...profile };
    store.saveUser(user);
    await permitCall('sync the user', () =>
      permit.api.users.sync({
        key,
        email: user.email,
        ...(user.firstName === null ? {} : { first_name: user.firstName }),
        ...(user.lastName === null ? {} : { last_name: user.lastName }),
      }),
    );
    await createBoard(store, permit, key, FIRST_LIST_TITLE);
    store.markOnboarded(key);
    return user;
  }

  return async (req, _res, next) => {
    const token = bearerToken(req.headers.authorization);
    if (token === undefined)
      throw new HttpError(401, 'Sign in first: send an Auth0 access token as a Bearer token');
    let key: string;
    try {
      key = await auth.verify(token);
    } catch {
      throw new HttpError(401, 'The access token is not valid');
    }

    const saved = store.getUser(key);
    if (saved?.onboarded === true) {
      req.activeUser = saved.user;
      next();
      return;
    }
    let pending = onboarding.get(key);
    if (pending === undefined) {
      pending = onboard(key, token).finally(() => onboarding.delete(key));
      onboarding.set(key, pending);
    }
    req.activeUser = await pending;
    next();
  };
}
