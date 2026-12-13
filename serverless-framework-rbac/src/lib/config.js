/**
 * The value of an environment variable the code can't run without.
 *
 * @param {string} name
 * @returns {string}
 */
export function requireEnv(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Set ${name}: see .env.example for what it holds`);
  }
  return value;
}

/** The shortest JWT_SECRET accepted: 32 bytes, the size of an HS256 key. */
export const MIN_SECRET_LENGTH = 32;

/**
 * The key that signs and verifies the login tokens.
 *
 * @returns {string}
 */
export function jwtSecret() {
  const secret = requireEnv('JWT_SECRET');
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters: make one with ` +
        '`openssl rand -base64 32`',
    );
  }
  return secret;
}
