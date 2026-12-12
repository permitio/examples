import { afterEach, describe, expect, it, vi } from 'vitest';
import { roleLabel } from '#app/data/users';
import { CHECKS } from '#app/permissions';
import { fetchPermissions } from '~/usePermissions';

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());

const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('fetchPermissions', () => {
  it('posts every check for the user to /bulk in one request', async () => {
    answer(CHECKS.map(() => false));

    await fetchPermissions('http://localhost:4000', 'jane.doe@taskflow.com');

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://localhost:4000/bulk');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      user: 'jane.doe@taskflow.com',
      resourcesAndActions: CHECKS,
    });
  });

  it('keys each answer action:resource, in the order the checks were sent', async () => {
    answer(CHECKS.map(({ action, resource }) => action === 'read' && resource !== 'settings'));

    const permissions = await fetchPermissions('http://localhost:4000', 'u');

    expect(Object.keys(permissions)).toHaveLength(CHECKS.length);
    expect(permissions['read:projects']).toBe(true);
    expect(permissions['create:projects']).toBe(false);
    expect(permissions['read:settings']).toBe(false);
  });

  it('passes the abort signal on', async () => {
    answer(CHECKS.map(() => true));
    const controller = new AbortController();

    await fetchPermissions('http://localhost:4000', 'u', controller.signal);

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  });

  it('fails when the service answers an error status', async () => {
    answer({ error: 'Permit could not check' }, 502);

    await expect(fetchPermissions('http://localhost:4000', 'u')).rejects.toThrow(
      'the permission service answered 502',
    );
  });

  it.each([
    ['an object', { permitted: true }],
    ['too few answers', [true]],
    ['answers that are not booleans', CHECKS.map(() => 'true')],
  ])('fails on %s', async (_case, body) => {
    answer(body);

    await expect(fetchPermissions('http://localhost:4000', 'u')).rejects.toThrow(
      'did not answer one boolean per check',
    );
  });

  it('fails when the service is unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(fetchPermissions('http://localhost:4000', 'u')).rejects.toThrow('Failed to fetch');
  });
});

describe('roleLabel', () => {
  it('spells a role key as words', () => {
    expect(roleLabel('project_manager')).toBe('Project Manager');
    expect(roleLabel('admin')).toBe('Admin');
  });
});
