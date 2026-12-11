import type { NextApiRequest, NextApiResponse } from 'next';
import supertokens from 'supertokens-node';
import { Error as SessionError, getSession } from 'supertokens-node/recipe/session';
import { backendConfig } from '#config/backendConfig';

let initialized = false;

/** Every API route runs in its own bundle, so each one makes sure SuperTokens is set up. */
export function ensureSuperTokensInit(): void {
  if (initialized) return;
  supertokens.init(backendConfig());
  initialized = true;
}

/**
 * The signed-in user's SuperTokens ID. Without a valid session it answers 401 itself and returns
 * `undefined`; the SuperTokens frontend then refreshes the session and retries the request, or
 * sends the user to sign in.
 */
export async function sessionUserId(
  req: NextApiRequest,
  res: NextApiResponse,
): Promise<string | undefined> {
  ensureSuperTokensInit();
  try {
    const session = await getSession(req, res);
    return session.getUserId();
  } catch (error) {
    if (!SessionError.isErrorFromSuperTokens(error)) throw error;
    res.status(401).json({ message: 'Sign in to continue.' });
    return undefined;
  }
}
