import { Error as SessionError } from 'supertokens-node/recipe/session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '#pages/api/auth/permit';
import { fake, resetFake } from '#test/fake-permit';
import { call } from '#test/http';
import { pdpDown } from '#test/permit-errors';
import { signedInAs, signedOut } from '#test/session';

vi.mock('permitio', async (importOriginal) =>
  (await import('#test/fake-permit')).withFakePermit(await importOriginal()),
);
vi.mock('supertokens-node/recipe/session', async (importOriginal) =>
  (await import('#test/session')).withFakeSession(await importOriginal()),
);

const USER = 'st-user-1';
const card = { type: 'card', tenant: 'SuperTokens' };
const post = (body: unknown) => call(handler, { method: 'POST', body });

beforeEach(() => {
  resetFake();
  signedInAs(USER);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/auth/permit', () => {
  it('answers 200 when Permit allows the action, and logs the decision', async () => {
    fake.check.mockResolvedValue(true);

    const answer = await post({ action: 'view-personal-info', resource: 'card' });

    expect(fake.check).toHaveBeenCalledWith(USER, 'view-personal-info', card);
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      permitted: true,
      message: `${USER} is PERMITTED to view-personal-info on card.`,
    });
    expect(console.info).toHaveBeenCalledWith(
      `${USER} is PERMITTED to view-personal-info on card.`,
    );
  });

  it('answers 403 when Permit denies the action', async () => {
    fake.check.mockResolvedValue(false);

    const answer = await post({ action: 'view-gpg-key', resource: 'card' });

    expect(fake.check).toHaveBeenCalledWith(USER, 'view-gpg-key', card);
    expect(answer.status).toBe(403);
    expect(answer.body).toEqual({
      permitted: false,
      message: `${USER} is NOT PERMITTED to view-gpg-key on card`,
    });
  });

  it('answers 401 without asking Permit when SuperTokens finds no valid session', async () => {
    signedOut(new SessionError({ type: SessionError.UNAUTHORISED, message: 'no session' }));

    const answer = await post({ action: 'view-personal-info', resource: 'card' });

    expect(answer.status).toBe(401);
    expect(fake.check).not.toHaveBeenCalled();
  });

  it('answers 401 for an expired session, so the frontend refreshes it and retries', async () => {
    signedOut(new SessionError({ type: SessionError.TRY_REFRESH_TOKEN, message: 'expired' }));

    const answer = await post({ action: 'view-personal-info', resource: 'card' });

    expect(answer.status).toBe(401);
  });

  it('lets an error that is not from SuperTokens fail the request', async () => {
    signedOut(new Error('core unreachable'));

    await expect(post({ action: 'view-personal-info', resource: 'card' })).rejects.toThrow(
      'core unreachable',
    );
  });

  it.each([
    ['an unknown action', { action: 'delete', resource: 'card' }],
    ['another resource', { action: 'view-gpg-key', resource: 'wallet' }],
    ['a missing action', { resource: 'card' }],
    ['no body', undefined],
  ])('answers 400 for %s', async (_case, body) => {
    const answer = await post(body);

    expect(answer.status).toBe(400);
    expect(fake.check).not.toHaveBeenCalled();
  });

  it('answers 502 when the PDP does not answer', async () => {
    fake.check.mockRejectedValue(pdpDown());

    const answer = await post({ action: 'view-personal-info', resource: 'card' });

    expect(answer.status).toBe(502);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  it('answers 405 to anything but POST', async () => {
    const answer = await call(handler, { method: 'GET' });

    expect(answer.status).toBe(405);
    expect(answer.headers).toEqual({ Allow: 'POST' });
  });
});
