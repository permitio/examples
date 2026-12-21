import type { Role } from '@/lib/personas';

/** The `user` query parameter of the element pages that signs in with the OIDC provider. */
export const OIDC_USER = 'oidc';

/** Where the provider sends the browser back after sign-in. Register it at the provider. */
export const CALLBACK_PATH = '/auth/callback';

/**
 * The role a user who signs in with the provider gets in the demo tenant the first time. An admin
 * can change it in the User Management element; later sign-ins keep the role the user has.
 */
export const NEW_USER_ROLE: Role = 'viewer';

/** What the browser needs to sign in with the provider: no secret, as for any public client. */
export interface OidcClientSettings {
  issuer: string;
  clientId: string;
}

/** The scopes the sign-in asks for: an ID token with the user's name and email. */
export const OIDC_SCOPES = 'openid profile email';

/** Who an element page logs in to the Elements: a demo user, or the user signed in with OIDC. */
export type Identity =
  | { kind: 'demo'; user: string }
  | { kind: 'oidc'; settings: OidcClientSettings };
