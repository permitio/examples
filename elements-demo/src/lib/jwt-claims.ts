/**
 * The `iss` and `aud` of the user JWTs the app signs. Setup pins both in the environment's JWKS
 * config, so Permit accepts only tokens minted for this app.
 */
export const JWT_ISSUER = 'urn:permit-examples:elements-demo';
export const JWT_AUDIENCE = 'permit-elements';
