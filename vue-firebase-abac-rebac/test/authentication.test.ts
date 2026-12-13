import { describe, expect, it, vi } from 'vitest';
import { useTestServer } from '#test/server';

const server = useTestServer();

describe('verifyIdToken', () => {
  it('answers 401 without a Bearer token, before asking Firebase or Permit', async () => {
    const response = await server.request('GET', '/api/meals');

    expect(response).toEqual({
      status: 401,
      body: { success: false, message: 'You are not signed in.' },
    });
    expect(server.auth.verifyIdToken).not.toHaveBeenCalled();
    expect(server.permit.check).not.toHaveBeenCalled();
  });

  it('answers 401 for a token Firebase rejects, and logs why', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await server.request('GET', '/api/meals', { token: 'forged' });

    expect(response).toEqual({
      status: 401,
      body: { success: false, message: 'Your sign-in is not valid. Sign in again.' },
    });
    expect(server.permit.check).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Rejected an ID token: Decoding Firebase ID token failed.');
    log.mockRestore();
  });

  it("asks Permit about the token's uid", async () => {
    const { status } = await server.request('GET', '/api/meals', { token: 'test:customer1' });

    expect(status).toBe(200);
    expect(server.auth.verifyIdToken).toHaveBeenCalledWith('test:customer1');
    expect(server.permit.check).toHaveBeenCalledWith('customer1', 'read', expect.anything());
  });
});
