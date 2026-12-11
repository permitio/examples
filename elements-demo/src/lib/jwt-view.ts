import { decodeJwt, decodeProtectedHeader } from 'jose';

/** A JWT's header and claims, for display. Nothing here is verified. */
export interface JwtView {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
}

/** The decoded parts of a JWT, or undefined when it is not one. */
export function viewJwt(token: string): JwtView | undefined {
  try {
    return { header: { ...decodeProtectedHeader(token) }, claims: { ...decodeJwt(token) } };
  } catch {
    return undefined;
  }
}
