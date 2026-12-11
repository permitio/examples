import { describe, expect, it, vi } from 'vitest';
import { fetchData, fetchModules, type Fetch } from '#src/opa';

const KEY = 'test-api-key-not-a-secret';

function fakeFetch(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body, { status }));
  return { fn, fetchFn: fn as unknown as Fetch };
}

describe('fetchModules', () => {
  it('lists the modules, sending the API key as a bearer token', async () => {
    const { fn, fetchFn } = fakeFetch(200, {
      result: [{ id: 'root.rego', raw: 'package permit.root\n', ast: {} }],
    });
    expect(await fetchModules('http://pdp:8181', KEY, fetchFn)).toEqual([
      { id: 'root.rego', raw: 'package permit.root\n' },
    ]);
    const [url, init] = fn.mock.calls[0] ?? [];
    expect(url).toBe('http://pdp:8181/v1/policies');
    expect(init?.headers).toEqual({ Authorization: `Bearer ${KEY}` });
  });

  it('reports OPA refusing the request, without the key', async () => {
    const { fetchFn } = fakeFetch(401, { code: 'unauthorized' });
    const run = fetchModules('http://pdp:8181', KEY, fetchFn);
    await expect(run).rejects.toThrow(
      'GET http://pdp:8181/v1/policies answered HTTP 401: {"code":"unauthorized"}',
    );
    await expect(run).rejects.not.toThrow(KEY);
  });

  it.each([
    ['no result', {}],
    ['a result that is no list', { result: {} }],
    ['a module without raw text', { result: [{ id: 'root.rego' }] }],
  ])('fails on %s', async (_name, body) => {
    const { fetchFn } = fakeFetch(200, body);
    await expect(fetchModules('http://pdp:8181', KEY, fetchFn)).rejects.toThrow(/OPA|result/);
  });
});

describe('fetchData', () => {
  it('returns the data document', async () => {
    const { fn, fetchFn } = fakeFetch(200, { result: { users: {} } });
    expect(await fetchData('http://pdp:8181', KEY, fetchFn)).toEqual({ users: {} });
    expect(fn.mock.calls[0]?.[0]).toBe('http://pdp:8181/v1/data');
  });

  it('fails on a data document that is no object', async () => {
    const { fetchFn } = fakeFetch(200, { result: [] });
    await expect(fetchData('http://pdp:8181', KEY, fetchFn)).rejects.toThrow(
      'OPA returned the data in an unknown shape',
    );
  });
});
