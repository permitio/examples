import { describe, expect, it } from 'vitest';
import { challengeFor, generateState, generateVerifier } from '#src/pkce';

describe('PKCE', () => {
  it('makes a 43-character base64url verifier, different each time', () => {
    const verifier = generateVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateVerifier()).not.toBe(verifier);
  });

  it('computes the S256 challenge from RFC 7636, appendix B', () => {
    expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('makes a random state', () => {
    expect(generateState()).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(generateState()).not.toBe(generateState());
  });
});
