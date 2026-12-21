import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError } from '#test/fakes';
import { testServer } from '#test/server';

const permit = await vi.hoisted(async () => (await import('#test/fake-permit')).fakePermit());
vi.mock('#server/utils/permit', () => ({ permit }));

const server = testServer();
const change = { user: 'rider1', role: 'rider', city: 'washington' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('POST /users', () => {
  it('syncs the user and grants the role in that city only', async () => {
    const reply = await server.post('/users', { ...change, isGrant: true });

    expect(reply).toMatchObject({
      status: 200,
      body: { message: 'Role rider granted to rider1 in washington' },
    });
    expect(permit.api.users.sync).toHaveBeenCalledWith({ key: 'rider1' });
    expect(permit.api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'rider1',
      role: 'rider',
      tenant: 'washington',
    });
  });

  it('revokes the role in that city', async () => {
    const reply = await server.post('/users', { ...change, isGrant: false });

    expect(reply.body).toEqual({ message: 'Role rider revoked from rider1 in washington' });
    expect(permit.api.roleAssignments.unassign).toHaveBeenCalledWith({
      user: 'rider1',
      role: 'rider',
      tenant: 'washington',
    });
  });

  it('asks Permit nothing: it is the demo user switcher', async () => {
    await server.post('/users', { ...change, isGrant: true });

    expect(permit.check).not.toHaveBeenCalled();
  });

  it('treats a role the user has already (409) as granted', async () => {
    permit.api.roleAssignments.assign.mockRejectedValue(apiError(409));

    const reply = await server.post('/users', { ...change, isGrant: true });

    expect(reply.status).toBe(200);
  });

  it('treats a role the user does not have (404) as revoked', async () => {
    permit.api.roleAssignments.unassign.mockRejectedValue(apiError(404));

    const reply = await server.post('/users', { ...change, isGrant: false });

    expect(reply.status).toBe(200);
  });

  it('answers 502 and logs it when Permit refuses the assignment', async () => {
    permit.api.roleAssignments.assign.mockRejectedValue(apiError(403));

    const reply = await server.post('/users', { ...change, isGrant: true });

    expect(reply).toMatchObject({
      status: 502,
      body: {
        message: 'Permit could not give rider1 the rider role in washington (Permit answered 403).',
      },
    });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('status code 403'));
  });

  it('answers 502 when the user cannot be synced, and assigns nothing', async () => {
    permit.api.users.sync.mockRejectedValue(apiError(500));

    const reply = await server.post('/users', { ...change, isGrant: true });

    expect(reply.status).toBe(502);
    expect(permit.api.roleAssignments.assign).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...change, role: 'chef', isGrant: true }, 'Unknown role: chef'],
    [{ ...change, city: 'oregon', isGrant: true }, 'Unknown city: oregon'],
    [{ ...change, isGrant: 'yes' }, 'isGrant must be true or false.'],
    [{ ...change, user: 'two words', isGrant: true }, 'user must be 1-64 letters'],
  ])('answers 400 for %j', async (body, message) => {
    const reply = await server.post<{ message: string }>('/users', body);

    expect(reply.status).toBe(400);
    expect(reply.body.message).toContain(message);
    expect(permit.api.users.sync).not.toHaveBeenCalled();
  });
});
