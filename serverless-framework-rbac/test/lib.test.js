import { afterEach, describe, expect, it, vi } from 'vitest';
import { jwtSecret, requireEnv } from '#src/lib/config';
import { caller, json, parseBody, text, withErrors } from '#src/lib/http';
import { apiEvent, ALICE } from '#test/events';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('requireEnv', () => {
  it('returns the value, and names the variable when it is missing or empty', () => {
    vi.stubEnv('SFR_TEST', 'value');
    expect(requireEnv('SFR_TEST')).toBe('value');
    vi.stubEnv('SFR_TEST', '');
    expect(() => requireEnv('SFR_TEST')).toThrow('Set SFR_TEST');
  });
});

describe('jwtSecret', () => {
  it('refuses a secret shorter than 32 characters', () => {
    vi.stubEnv('JWT_SECRET', 'x'.repeat(31));
    expect(() => jwtSecret()).toThrow('at least 32 characters');
    vi.stubEnv('JWT_SECRET', 'x'.repeat(32));
    expect(jwtSecret()).toBe('x'.repeat(32));
  });
});

describe('http', () => {
  it('json sets the status, the CORS header and the body', () => {
    expect(json(201, { ok: true })).toEqual({
      statusCode: 201,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: '{"ok":true}',
    });
  });

  it('parseBody reads plain and base64 JSON objects, and nothing else', () => {
    expect(parseBody({ body: '{"a":1}', isBase64Encoded: false })).toEqual({ a: 1 });
    const encoded = Buffer.from('{"a":2}').toString('base64');
    expect(parseBody({ body: encoded, isBase64Encoded: true })).toEqual({ a: 2 });
    for (const body of [null, '', '{', '[1]', '"text"', 'null']) {
      expect(parseBody({ body, isBase64Encoded: false })).toBeUndefined();
    }
  });

  it('text trims and bounds strings', () => {
    expect(text('  Specs ', 10)).toBe('Specs');
    expect(text('   ', 10)).toBeUndefined();
    expect(text('x'.repeat(11), 10)).toBeUndefined();
    expect(text(7, 10)).toBeUndefined();
  });

  it('caller reads the authorizer context, and throws without one', () => {
    expect(caller(apiEvent({ authorizer: ALICE }))).toEqual(ALICE);
    expect(() => caller(apiEvent())).toThrow('no email or department');
  });

  it('withErrors turns an exception into a logged 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = withErrors('do the thing', async () => {
      throw new Error('boom');
    });
    const result = await failing(apiEvent());
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body)).toEqual({ message: 'Internal error: could not do the thing' });
    expect(log).toHaveBeenCalledWith('do the thing failed:', expect.any(Error));
  });
});
