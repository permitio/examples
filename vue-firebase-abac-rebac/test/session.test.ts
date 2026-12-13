import { describe, expect, it } from 'vitest';
import { useTestServer } from '#test/server';

describe('authentication and POST /api/session', () => {
  const server = useTestServer();

  it('answers 401 without a token, with a malformed header, and with an invalid token', async () => {
    expect((await server.request('GET', '/api/meals')).status).toBe(401);
    expect((await server.request('GET', '/api/meals', { token: '' })).status).toBe(401);
    const invalid = await server.request('GET', '/api/meals', { token: 'forged' });
    expect(invalid).toEqual({
      status: 401,
      body: {
        success: false,
        message: 'Your sign-in has expired or is not valid. Sign in again.',
      },
    });
    expect(server.permit.check).not.toHaveBeenCalled();
  });

  it('syncs a demo user to Permit and answers their roles and rides', async () => {
    const response = await server.request('POST', '/api/session', { user: 'rider1' });
    expect(response).toEqual({
      status: 200,
      body: {
        success: true,
        data: { uid: 'rider1', name: 'Rita Rider', roles: ['rider'], numberOfRides: 620 },
      },
    });
    expect(server.permit.api.users.sync).toHaveBeenCalledWith({
      key: 'rider1',
      first_name: 'Rita Rider',
      email: 'rider1@example.com',
    });
    expect(server.permit.api.roleAssignments.assign).not.toHaveBeenCalled();
  });

  it('gives a new user the customer role, once', async () => {
    const first = await server.request('POST', '/api/session', { user: 'new-google-user' });
    expect(first.body).toMatchObject({ data: { roles: ['customer'], numberOfRides: 0 } });
    expect(server.permit.api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'new-google-user',
      role: 'customer',
      tenant: 'default',
    });

    await server.request('POST', '/api/session', { user: 'new-google-user' });
    expect(server.permit.api.roleAssignments.assign).toHaveBeenCalledTimes(1);
  });

  it('ignores instance roles when listing the roles', async () => {
    server.permit.state.roles.delete('vendor2');
    server.permit.api.roleAssignments.assign({
      user: 'vendor2',
      role: 'vendor',
      resource_instance: 'Order:abcd1234',
    });
    const response = await server.request('POST', '/api/session', { user: 'vendor2' });
    expect(response.body).toMatchObject({ data: { roles: ['customer'] } });
  });

  it('answers 502 when Permit cannot be reached', async () => {
    server.permit.api.users.sync.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const response = await server.request('POST', '/api/session', { user: 'customer1' });
    expect(response).toEqual({
      status: 502,
      body: { success: false, message: 'Permit could not sync user customer1.' },
    });
  });
});
