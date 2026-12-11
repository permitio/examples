import { FetchError, JwksValidationError } from 'aws-jwt-verify/error';
import { describe, expect, it } from 'vitest';
import { AuthError, authenticate, bearerToken } from '#src/auth';
import { accessToken, SUB, testVerifiers } from '#test/tokens';

describe('bearerToken', () => {
  it.each([
    ['Bearer abc.def.ghi', 'abc.def.ghi'],
    ['bearer abc', 'abc'],
    ['  Bearer   abc  ', 'abc'],
  ])('reads %j', (header, token) => {
    expect(bearerToken(header)).toBe(token);
  });

  it.each([undefined, '', 'Bearer', 'Bearer a b', 'Basic abc', 'abc'])(
    'refuses %j with a 401',
    (header) => {
      expect(() => bearerToken(header)).toThrow(
        expect.objectContaining({ name: 'AuthError', status: 401 }),
      );
    },
  );
});

describe('authenticate', () => {
  const failing = (err: unknown) => ({ verify: () => Promise.reject(err) });

  it('returns the verified payload', async () => {
    const payload = await authenticate(testVerifiers().access, `Bearer ${accessToken()}`);
    expect(payload.sub).toBe(SUB);
  });

  it.each([
    ['the JWKS cannot be fetched', new FetchError('https://cognito/jwks', 'ECONNRESET')],
    ['the JWKS is malformed', new JwksValidationError('JWKS does not have keys')],
  ])('answers 502 when %s', async (_why, err) => {
    const result = authenticate(failing(err), 'Bearer x');
    await expect(result).rejects.toBeInstanceOf(AuthError);
    await expect(result).rejects.toMatchObject({ status: 502 });
  });

  it('passes on errors that are not about the token', async () => {
    const bug = new TypeError('a bug');
    await expect(authenticate(failing(bug), 'Bearer x')).rejects.toBe(bug);
  });
});
