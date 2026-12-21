import { Error as SessionError } from 'supertokens-node/recipe/session';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_GPG_KEY } from '#lib/policy';
import handler from '#pages/api/auth/gpg-key';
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

beforeEach(() => {
  resetFake();
  signedInAs(USER);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/auth/gpg-key', () => {
  it('returns the key when Permit allows view-gpg-key on card', async () => {
    fake.check.mockResolvedValue(true);

    const answer = await call(handler);

    expect(fake.check).toHaveBeenCalledWith(USER, 'view-gpg-key', {
      type: 'card',
      tenant: 'SuperTokens',
    });
    expect(answer).toMatchObject({ status: 200, body: { gpg: DEMO_GPG_KEY } });
  });

  it('answers 403 without the key when Permit denies it', async () => {
    const answer = await call(handler);

    expect(answer.status).toBe(403);
    expect(JSON.stringify(answer.body)).not.toContain(DEMO_GPG_KEY);
  });

  it('answers 401 without asking Permit when there is no session', async () => {
    signedOut(new SessionError({ type: SessionError.UNAUTHORISED, message: 'no session' }));

    const answer = await call(handler);

    expect(answer.status).toBe(401);
    expect(fake.check).not.toHaveBeenCalled();
  });

  it('answers 502 when the PDP does not answer', async () => {
    fake.check.mockRejectedValue(pdpDown());

    const answer = await call(handler);

    expect(answer.status).toBe(502);
  });

  it('answers 405 to anything but GET', async () => {
    const answer = await call(handler, { method: 'POST' });

    expect(answer).toMatchObject({ status: 405, headers: { Allow: 'GET' } });
  });
});
