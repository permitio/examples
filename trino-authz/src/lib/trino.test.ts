import { afterEach, describe, expect, it, vi } from 'vitest';
import { runQuery, trinoSettings, TrinoQueryError } from '@/lib/trino';
import { denied, fakeTrino } from '@/test/fake-trino';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('trinoSettings', () => {
  it('has defaults for a local Trino and trims a trailing slash', () => {
    expect(trinoSettings({})).toEqual({
      server: 'http://localhost:8080',
      catalog: 'postgresql',
      schema: 'public',
    });
    expect(trinoSettings({ TRINO_SERVER: 'http://trino:8080/' }).server).toBe('http://trino:8080');
  });
});

describe('runQuery', () => {
  it('runs the statement as the user and follows nextUri to the rows', async () => {
    const calls = fakeTrino(() => ({
      columns: ['id', 'name'],
      data: [
        [1, 'a'],
        [2, 'b'],
      ],
    }));

    const rows = await runQuery('SELECT id, name FROM projects', 'alice');

    expect(rows).toEqual([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ]);
    expect(calls).toEqual([
      {
        sql: 'SELECT id, name FROM projects',
        user: 'alice',
        catalog: 'postgresql',
        schema: 'public',
      },
    ]);
  });

  it('throws an access-denied error when the PDP denied a check', async () => {
    fakeTrino(() => denied('Cannot select from columns [id] in table projects'));

    const error = await runQuery('SELECT id FROM projects', 'dave').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TrinoQueryError);
    expect((error as TrinoQueryError).accessDenied).toBe(true);
    expect((error as TrinoQueryError).message).toContain('Cannot select from columns');
  });

  it('marks other query errors as not denied', async () => {
    fakeTrino(() => ({ error: { message: 'line 1:8: bad', errorName: 'SYNTAX_ERROR' } }));

    const error = await runQuery('SELECT', 'admin').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TrinoQueryError);
    expect((error as TrinoQueryError).accessDenied).toBe(false);
  });

  it('reports an HTTP error with its status and body', async () => {
    vi.stubGlobal('fetch', async () => new Response('overloaded', { status: 503 }));

    await expect(runQuery('SELECT 1', 'admin')).rejects.toThrow(
      'Trino answered 503 to "SELECT 1": overloaded',
    );
  });

  it('names TRINO_SERVER when Trino cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });

    await expect(runQuery('SELECT 1', 'admin')).rejects.toThrow(
      'Could not reach Trino at http://trino.test:8080 (is TRINO_SERVER right?)',
    );
  });
});
