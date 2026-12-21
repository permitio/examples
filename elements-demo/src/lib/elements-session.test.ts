import { beforeEach, describe, expect, it, vi } from 'vitest';

const elements = vi.hoisted(() => ({
  login: vi.fn<(args: Record<string, unknown>) => Promise<boolean>>(),
  logout: vi.fn<() => Promise<boolean>>(),
}));

vi.mock('@permitio/permit-js', () => ({
  default: { elements },
  LoginMethod: { frontendOnly: 'frontendOnly' },
}));

const login = (userJwt: string) => ({
  userJwt,
  tenant: 'default',
  envId: 'env1',
  permitApiUrl: 'https://api.permit.io',
});

// The session is module state: each test starts from a fresh copy of the module.
async function freshSession() {
  vi.resetModules();
  return import('@/lib/elements-login');
}

beforeEach(() => {
  elements.login.mockReset().mockResolvedValue(true);
  elements.logout.mockReset().mockResolvedValue(true);
});

describe('loginToElements', () => {
  it('logs the user in with frontendOnly and the JWT, tenant and envId', async () => {
    const { loginToElements } = await freshSession();
    await loginToElements('alice@example.com', login('jwt-a'));
    expect(elements.logout).not.toHaveBeenCalled();
    expect(elements.login).toHaveBeenCalledExactlyOnceWith({
      loginMethod: 'frontendOnly',
      ...login('jwt-a'),
    });
  });

  it("keeps the user's session when the same user logs in again", async () => {
    const { loginToElements } = await freshSession();
    await loginToElements('alice@example.com', login('jwt-a'));
    await loginToElements('alice@example.com', login('jwt-a2'));
    expect(elements.login).toHaveBeenCalledOnce();
    expect(elements.logout).not.toHaveBeenCalled();
  });

  it("ends another user's session before logging the new user in", async () => {
    const { loginToElements } = await freshSession();
    await loginToElements('alice@example.com', login('jwt-a'));
    await loginToElements('bob@example.com', login('jwt-b'));
    expect(elements.logout).toHaveBeenCalledOnce();
    expect(elements.login).toHaveBeenLastCalledWith(expect.objectContaining({ userJwt: 'jwt-b' }));
    expect(elements.logout.mock.invocationCallOrder[0]).toBeLessThan(
      elements.login.mock.invocationCallOrder[1] ?? 0,
    );
  });

  it('logs in again after a failed login', async () => {
    const { loginToElements } = await freshSession();
    elements.login.mockRejectedValueOnce('USER_NOT_FOUND');
    await expect(loginToElements('alice@example.com', login('jwt-a'))).rejects.toBe(
      'USER_NOT_FOUND',
    );
    await loginToElements('alice@example.com', login('jwt-a'));
    expect(elements.login).toHaveBeenCalledTimes(2);
  });
});

describe('logoutOfElements', () => {
  it('ends the session, so the next login logs in again', async () => {
    const { loginToElements, logoutOfElements } = await freshSession();
    await loginToElements('alice@example.com', login('jwt-a'));
    await logoutOfElements();
    expect(elements.logout).toHaveBeenCalledOnce();
    await loginToElements('alice@example.com', login('jwt-a'));
    expect(elements.login).toHaveBeenCalledTimes(2);
    expect(elements.logout).toHaveBeenCalledOnce();
  });
});
