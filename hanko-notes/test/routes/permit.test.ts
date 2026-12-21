import { describe, expect, it } from 'vitest';
import { POST } from '@/app/api/permit/route';
import { sessionToken } from '#test/hanko-fake';
import { body, request, signedIn } from '#test/http';
import { permitApiError, permitFake } from '#test/permit-fake';

describe('POST /api/permit', () => {
  it('creates a new user with the user role in the default tenant', async () => {
    const cookie = await signedIn('new-user', 'new@example.com');
    const response = await POST(request('/api/permit', { method: 'POST', cookie }));
    expect(response.status).toBe(201);
    expect(await body(response)).toEqual({ key: 'new-user', created: true });
    expect(permitFake.api.users.sync).toHaveBeenCalledWith({
      key: 'new-user',
      email: 'new@example.com',
    });
    expect(permitFake.api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'new-user',
      role: 'user',
      tenant: 'default',
    });
  });

  it('leaves a user Permit already knows as they are, so an admin keeps the role', async () => {
    permitFake.api.users.get.mockResolvedValue({ key: 'admin-user' });
    const cookie = await signedIn('admin-user');
    const response = await POST(request('/api/permit', { method: 'POST', cookie }));
    expect(response.status).toBe(200);
    expect(await body(response)).toEqual({ key: 'admin-user', created: false });
    expect(permitFake.api.users.sync).not.toHaveBeenCalled();
    expect(permitFake.api.roleAssignments.assign).not.toHaveBeenCalled();
  });

  it('answers 401 without a Hanko session and syncs nobody', async () => {
    const response = await POST(request('/api/permit', { method: 'POST' }));
    expect(response.status).toBe(401);
    expect(permitFake.api.users.sync).not.toHaveBeenCalled();
  });

  it('answers 401 for an expired token', async () => {
    const token = await sessionToken('late', { expiresIn: '-1m' });
    const response = await POST(
      request('/api/permit', { method: 'POST', cookie: `hanko=${token}` }),
    );
    expect(response.status).toBe(401);
  });

  it("answers 502 with Permit's reason when the lookup fails with another status", async () => {
    permitFake.api.users.get.mockRejectedValue(permitApiError(401, 'Invalid API key'));
    const cookie = await signedIn('someone');
    const response = await POST(request('/api/permit', { method: 'POST', cookie }));
    expect(response.status).toBe(502);
    expect(await body(response)).toMatchObject({
      message: 'Could not sync you to Permit: Invalid API key',
    });
    expect(permitFake.api.users.sync).not.toHaveBeenCalled();
  });

  it('answers 502 when the role assignment fails', async () => {
    permitFake.api.roleAssignments.assign.mockRejectedValue(permitApiError(404, 'No such role'));
    const cookie = await signedIn('someone');
    const response = await POST(request('/api/permit', { method: 'POST', cookie }));
    expect(response.status).toBe(502);
    expect(await body(response)).toMatchObject({ error: 'PermitSyncFailed' });
  });
});
