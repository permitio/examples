import { vi } from 'vitest';

/** What the fake coordinator answers to one statement. */
export type TrinoAnswer =
  | { columns: string[]; data: unknown[][] }
  | { error: { message: string; errorName: string } };

export interface TrinoCall {
  sql: string;
  user: string | null;
  catalog: string | null;
  schema: string | null;
}

export const denied = (message: string): TrinoAnswer => ({
  error: { message: `Access Denied: ${message}`, errorName: 'PERMISSION_DENIED' },
});

/** Trino's answer to an INSERT or DELETE on a table that masks a column for the user. */
export const maskedWrite = (message: string): TrinoAnswer => ({
  error: { message: `line 1:1: ${message}`, errorName: 'NOT_SUPPORTED' },
});

export const count = (rows: number): TrinoAnswer => ({ columns: ['rows'], data: [[rows]] });

/**
 * Replaces `fetch` with a Trino coordinator that answers each statement with `answer(sql, user)`.
 * Like Trino, it first answers with a queued page and a `nextUri`, so the client must follow it.
 */
export function fakeTrino(answer: (sql: string, user: string) => TrinoAnswer): TrinoCall[] {
  const calls: TrinoCall[] = [];
  const pending = new Map<string, TrinoAnswer>();
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    if (url === 'http://trino.test:8080/v1/statement') {
      const sql = String(init?.body);
      const user = headers.get('X-Trino-User');
      calls.push({
        sql,
        user,
        catalog: headers.get('X-Trino-Catalog'),
        schema: headers.get('X-Trino-Schema'),
      });
      const id = String(calls.length);
      pending.set(id, answer(sql, user ?? ''));
      return Response.json({ id, nextUri: `http://trino.test:8080/v1/statement/queued/${id}` });
    }
    const id = url.split('/').at(-1) ?? '';
    const result = pending.get(id);
    if (result === undefined) return new Response('unknown query', { status: 404 });
    if ('error' in result) return Response.json({ id, error: result.error });
    const columns = result.columns.map((name) => ({ name, type: 'varchar' }));
    return Response.json({ id, columns, data: result.data });
  });
  return calls;
}

/** A whitespace-normalized statement, for comparing the SQL the routes send. */
export const oneLine = (sql: string) => sql.replaceAll(/\s+/g, ' ').trim();
