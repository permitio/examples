import { describe, expect, it } from 'vitest';
import { apiRequest, sessionCookie } from '#test/http';
import { permitApiError, permitFake } from '#test/permit-fake';
import { ROLES_CLAIM } from '@/lib/config';
import { getServerSideProps } from '@/pages/postLogin/index';

async function visit(cookie?: string) {
  const req = apiRequest({ method: 'GET', ...(cookie === undefined ? {} : { cookie }) });
  return getServerSideProps({ req, res: {}, query: {}, resolvedUrl: '/postLogin' } as never);
}

describe('/postLogin', () => {
  it('sends a visitor without a session to the Auth0 login', async () => {
    expect(await visit()).toEqual({ redirect: { destination: '/auth/login', permanent: false } });
    expect(permitFake.api.users.get).not.toHaveBeenCalled();
  });

  it('syncs the signed-in user and their roles, then goes to the task list', async () => {
    const cookie = await sessionCookie({ sub: 'auth0|dana', [ROLES_CLAIM]: ['manager'] });
    expect(await visit(cookie)).toEqual({ redirect: { destination: '/', permanent: false } });
    expect(permitFake.api.users.sync).toHaveBeenCalledWith({ key: 'auth0|dana' });
    expect(permitFake.api.users.assignRole).toHaveBeenCalledWith({
      user: 'auth0|dana',
      role: 'manager',
      tenant: 'default',
    });
  });

  it('fails with the user and Permit message when the sync fails', async () => {
    permitFake.api.users.sync.mockRejectedValueOnce(permitApiError(403, 'key is read-only'));
    const cookie = await sessionCookie({ sub: 'auth0|erin' });
    await expect(visit(cookie)).rejects.toThrow(
      'Syncing auth0|erin to Permit failed: key is read-only',
    );
  });
});
