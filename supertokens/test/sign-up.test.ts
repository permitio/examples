import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backendConfig, syncNewUsersToPermit } from '#config/backendConfig';
import { fake, resetFake } from '#test/fake-permit';
import { apiError } from '#test/permit-errors';

vi.mock('permitio', async (importOriginal) =>
  (await import('#test/fake-permit')).withFakePermit(await importOriginal()),
);

type SignUp = Parameters<typeof syncNewUsersToPermit>[0];
type Input = Parameters<SignUp>[0];

const revokeSession = vi.fn<() => Promise<void>>();
const input = {} as Input;

function signedUp(id: string, email: string): SignUp {
  return vi.fn(async () => ({
    status: 'OK' as const,
    user: { id, emails: [email] },
    session: { revokeSession },
  })) as unknown as SignUp;
}

beforeEach(() => {
  resetFake();
  revokeSession.mockReset().mockResolvedValue();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('syncNewUsersToPermit', () => {
  it('syncs a new user with its SuperTokens ID as the key and gives a permit.io address Friend', async () => {
    const response = await syncNewUsersToPermit(signedUp('st-1', 'dev@permit.io'))(input);

    expect(response.status).toBe('OK');
    expect(fake.api.users.sync).toHaveBeenCalledWith({ key: 'st-1', email: 'dev@permit.io' });
    expect(fake.api.users.assignRole).toHaveBeenCalledWith({
      user: 'st-1',
      role: 'Friend',
      tenant: 'SuperTokens',
    });
  });

  it('gives any other address the Stranger role', async () => {
    await syncNewUsersToPermit(signedUp('st-2', 'someone@example.com'))(input);

    expect(fake.api.users.assignRole).toHaveBeenCalledWith({
      user: 'st-2',
      role: 'Stranger',
      tenant: 'SuperTokens',
    });
  });

  it('syncs the user before assigning its role', async () => {
    await syncNewUsersToPermit(signedUp('st-1', 'dev@permit.io'))(input);

    const synced = fake.api.users.sync.mock.invocationCallOrder[0] ?? Infinity;
    const assigned = fake.api.users.assignRole.mock.invocationCallOrder[0] ?? -Infinity;
    expect(synced).toBeLessThan(assigned);
  });

  it('passes a failed sign-up through without touching Permit', async () => {
    const failed = vi.fn(async () => ({ status: 'EMAIL_ALREADY_EXISTS_ERROR' as const }));

    const response = await syncNewUsersToPermit(failed as unknown as SignUp)(input);

    expect(response).toEqual({ status: 'EMAIL_ALREADY_EXISTS_ERROR' });
    expect(fake.api.users.sync).not.toHaveBeenCalled();
  });

  it('revokes the new session and shows an error when Permit refuses the user', async () => {
    fake.api.users.assignRole.mockRejectedValue(apiError(404, { message: 'tenant not found' }));

    const response = await syncNewUsersToPermit(signedUp('st-1', 'dev@permit.io'))(input);

    expect(revokeSession).toHaveBeenCalled();
    expect(response).toEqual({
      status: 'GENERAL_ERROR',
      message: expect.stringContaining('Permit'),
    });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('tenant not found'));
  });
});

describe('backendConfig', () => {
  it('reads the core and the app address from the environment', () => {
    const config = backendConfig({
      SUPERTOKENS_CONNECTION_URI: 'http://supertokens:3567',
      APP_URL: 'http://localhost:3217',
    });

    expect(config.supertokens?.connectionURI).toBe('http://supertokens:3567');
    expect(config.appInfo).toMatchObject({
      apiDomain: 'http://localhost:3217',
      websiteDomain: 'http://localhost:3217',
      apiBasePath: '/api/auth',
      websiteBasePath: '/auth',
    });
  });

  it('defaults to a core and an app on localhost', () => {
    const config = backendConfig({});

    expect(config.supertokens?.connectionURI).toBe('http://localhost:3567');
    expect(config.appInfo.apiDomain).toBe('http://localhost:3000');
  });
});
