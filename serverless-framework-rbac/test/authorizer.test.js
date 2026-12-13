import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { handler, wholeStage } from '#src/auth/authorizer';

/** @typedef {import('aws-lambda').APIGatewayTokenAuthorizerEvent} TokenEvent */

const SECRET = 'unit-test-secret-at-least-32-characters';
vi.stubEnv('JWT_SECRET', SECRET);

const METHOD_ARN = 'arn:aws:execute-api:us-east-1:123456789012:abc123/dev/GET/documents/42';

/**
 * @param {string} authorizationToken
 * @returns {TokenEvent}
 */
function tokenEvent(authorizationToken) {
  return { type: 'TOKEN', methodArn: METHOD_ARN, authorizationToken };
}

/**
 * @param {object} claims
 * @param {string} [secret]
 * @param {jwt.SignOptions} [options]
 */
function sign(claims, secret = SECRET, options = {}) {
  return jwt.sign(claims, secret, { subject: 'alice@example.com', ...options });
}

describe('authorizer', () => {
  it('allows the whole stage and passes the user in the context', async () => {
    const token = sign({ department: 'Engineering', classification: 'Admin' });
    const result = await handler(tokenEvent(`Bearer ${token}`));
    expect(result.principalId).toBe('alice@example.com');
    expect(result.policyDocument.Statement).toEqual([
      {
        Action: 'execute-api:Invoke',
        Effect: 'Allow',
        Resource: 'arn:aws:execute-api:us-east-1:123456789012:abc123/dev/*',
      },
    ]);
    expect(result.context).toEqual({
      userId: 'alice@example.com',
      email: 'alice@example.com',
      department: 'Engineering',
      classification: 'Admin',
    });
  });

  it.each([
    ['no header', ''],
    ['no Bearer prefix', sign({ department: 'Engineering' })],
    ['a token signed with another key', `Bearer ${sign({ department: 'QA' }, 'x'.repeat(40))}`],
    // The original example signed with the user's email, so anyone could make this token.
    ['a token signed with the email', `Bearer ${sign({ department: 'QA' }, 'alice@example.com')}`],
    ['an expired token', `Bearer ${sign({ department: 'QA' }, SECRET, { expiresIn: -10 })}`],
    ['a token without a department', `Bearer ${sign({ classification: 'Admin' })}`],
    [
      'an unsigned token',
      `Bearer ${jwt.sign({ sub: 'a', department: 'QA' }, null, { algorithm: 'none' })}`,
    ],
    ['garbage', 'Bearer not-a-jwt'],
  ])('rejects %s with Unauthorized (401)', async (_case, header) => {
    await expect(handler(tokenEvent(header))).rejects.toThrow('Unauthorized');
  });
});

describe('wholeStage', () => {
  it('keeps the API and stage of the method ARN', () => {
    expect(wholeStage(METHOD_ARN)).toBe('arn:aws:execute-api:us-east-1:123456789012:abc123/dev/*');
  });
});
