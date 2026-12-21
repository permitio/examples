import { describe, expect, it } from 'vitest';
import { apiRequest, apiResponse } from '#test/http';
import { permitApiError, permitFake } from '#test/permit-fake';
import { displayName, toAppUsers } from '@/lib/users';
import users from '@/pages/api/users';

async function call(method = 'GET') {
  const { res, sent } = apiResponse();
  await users(apiRequest({ method, url: '/api/users' }), res);
  return sent;
}

describe('/api/users', () => {
  it('lists the Permit users by name, with their keys', async () => {
    permitFake.api.users.list.mockResolvedValueOnce({
      data: [
        { key: 'viewer@permit-todo.app', first_name: 'Equal', last_name: 'Viewer' },
        { key: 'admin@permit-todo.app', first_name: 'Thor', last_name: 'Admin' },
      ],
      page_count: 1,
    });
    const sent = await call();
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual([
      { key: 'viewer@permit-todo.app', name: 'Equal Viewer' },
      { key: 'admin@permit-todo.app', name: 'Thor Admin' },
    ]);
    expect(permitFake.api.users.list).toHaveBeenCalledWith({ page: 1, perPage: 100 });
  });

  it('reads every page', async () => {
    permitFake.api.users.list
      .mockResolvedValueOnce({ data: [{ key: 'a' }], page_count: 2 })
      .mockResolvedValueOnce({ data: [{ key: 'b' }], page_count: 2 });
    const sent = await call();
    expect(sent.body).toEqual([
      { key: 'a', name: 'a' },
      { key: 'b', name: 'b' },
    ]);
    expect(permitFake.api.users.list).toHaveBeenLastCalledWith({ page: 2, perPage: 100 });
  });

  it('answers an empty list for an environment with no users', async () => {
    const sent = await call();
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual([]);
  });

  it('answers 502 when Permit fails', async () => {
    permitFake.api.users.list.mockRejectedValueOnce(permitApiError(401, 'invalid API key'));
    const sent = await call();
    expect(sent.status).toBe(502);
    expect(sent.body).toEqual({ message: 'listing users failed' });
  });

  it('answers 405 to anything but GET', async () => {
    const sent = await call('POST');
    expect(sent.status).toBe(405);
    expect(sent.headers['allow']).toBe('GET');
    expect(permitFake.api.users.list).not.toHaveBeenCalled();
  });
});

describe('displayName', () => {
  it('prefers the names, then the email, then the key', () => {
    expect(displayName({ key: 'k', first_name: 'Thor', last_name: 'Admin', email: 'e' })).toBe(
      'Thor Admin',
    );
    expect(displayName({ key: 'k', first_name: 'Thor', last_name: null })).toBe('Thor');
    expect(displayName({ key: 'k', first_name: '', email: 'thor@x.app' })).toBe('thor@x.app');
    expect(displayName({ key: 'k' })).toBe('k');
  });

  it('sorts the picker by name', () => {
    expect(
      toAppUsers([
        { key: 'b', first_name: 'Zed' },
        { key: 'a', first_name: 'Ann' },
      ]),
    ).toEqual([
      { key: 'a', name: 'Ann' },
      { key: 'b', name: 'Zed' },
    ]);
  });
});
