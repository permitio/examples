import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { FetchError, JwksValidationError, JwtBaseError } from 'aws-jwt-verify/error';
import type { CognitoAccessTokenPayload, CognitoIdTokenPayload } from 'aws-jwt-verify/jwt-model';
import type { CognitoConfig } from '#src/config';

/** Checks a Cognito token's signature, issuer, expiry, client and `token_use`. */
export interface Verifier<Payload> {
  verify(jwt: string): Promise<Payload>;
}

export interface TokenVerifiers {
  /** For the API calls: the browser sends the access token with each one. */
  access: Verifier<CognitoAccessTokenPayload>;
  /** For the sync: only the ID token carries the user's email. */
  id: Verifier<CognitoIdTokenPayload>;
}

/**
 * Verifiers for the user pool's tokens. They fetch the pool's signing keys (its JWKS) from Cognito
 * on first use and cache them.
 */
export function createVerifiers({ userPoolId, clientId }: CognitoConfig): TokenVerifiers {
  return {
    access: CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: 'access' }),
    id: CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: 'id' }),
  };
}

/** The request carries no valid token (401), or Cognito's signing keys are out of reach (502). */
export class AuthError extends Error {
  override name = 'AuthError';
  readonly status: 401 | 502;
  constructor(status: 401 | 502, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** The token in an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | undefined): string {
  const match = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '');
  if (match?.[1] === undefined)
    throw new AuthError(401, 'Send the Cognito token as Authorization: Bearer <token>');
  return match[1];
}

/**
 * Verifies the request's bearer token. A token that fails a check is the caller's problem (401);
 * failing to fetch or read the pool's signing keys is not (502).
 */
export async function authenticate<Payload>(
  verifier: Verifier<Payload>,
  authorization: string | undefined,
): Promise<Payload> {
  const token = bearerToken(authorization);
  try {
    return await verifier.verify(token);
  } catch (err) {
    if (err instanceof FetchError || err instanceof JwksValidationError)
      throw new AuthError(502, `Could not get the user pool's signing keys: ${err.message}`, {
        cause: err,
      });
    if (err instanceof JwtBaseError)
      throw new AuthError(401, `The Cognito token is not valid: ${err.message}`, { cause: err });
    throw err;
  }
}
