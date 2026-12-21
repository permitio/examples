/**
 * A minimal client for Trino's REST protocol: POST the statement to `/v1/statement`, then follow
 * `nextUri` until the query finishes. Every query runs as the given Trino user, so Trino asks the
 * Permit PDP whether that user may run it, and which row filters and column masks apply.
 */

export interface TrinoSettings {
  /** The Trino coordinator, for example `http://localhost:8080`. */
  server: string;
  catalog: string;
  schema: string;
}

export function trinoSettings(
  env: Readonly<Record<string, string | undefined>> = process.env,
): TrinoSettings {
  return {
    server: (env['TRINO_SERVER'] || 'http://localhost:8080').replace(/\/+$/, ''),
    catalog: env['TRINO_CATALOG'] || 'postgresql',
    schema: env['TRINO_SCHEMA'] || 'public',
  };
}

interface TrinoColumn {
  name: string;
  type: string;
}

interface TrinoErrorBody {
  message?: string;
  errorName?: string;
  errorType?: string;
}

/** One page of a query's results, as Trino's REST protocol returns it. */
interface TrinoPage {
  nextUri?: string;
  columns?: TrinoColumn[];
  data?: unknown[][];
  error?: TrinoErrorBody;
}

export type TrinoRow = Record<string, unknown>;

/** A query that Trino rejected or that failed while running. */
export class TrinoQueryError extends Error {
  readonly errorName: string;

  constructor(message: string, errorName: string) {
    super(message);
    this.name = 'TrinoQueryError';
    this.errorName = errorName;
  }

  /** Trino refused the query because the PDP denied one of its checks. */
  get accessDenied(): boolean {
    return this.errorName === 'PERMISSION_DENIED';
  }

  /**
   * Trino refused a write because the table masks a column for this user. Trino rejects an INSERT
   * or DELETE on a masked table before it asks the PDP about the write itself, so for a user whose
   * policy masks columns this error is the refusal.
   */
  get maskedWrite(): boolean {
    return this.errorName === 'NOT_SUPPORTED' && /column mask/i.test(this.message);
  }
}

async function readPage(response: Response, sql: string): Promise<TrinoPage> {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Trino answered ${response.status} to "${sql}": ${body}`);
  }
  return (await response.json()) as TrinoPage;
}

/** Runs one SQL statement as `user` and returns its rows, keyed by column name. */
export async function runQuery(
  sql: string,
  user: string,
  settings: TrinoSettings = trinoSettings(),
): Promise<TrinoRow[]> {
  const headers = {
    'X-Trino-User': user,
    'X-Trino-Catalog': settings.catalog,
    'X-Trino-Schema': settings.schema,
    'X-Trino-Source': 'permit-trino-authz-example',
  };
  let response: Response;
  try {
    response = await fetch(`${settings.server}/v1/statement`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'text/plain' },
      body: sql,
    });
  } catch (error) {
    throw new Error(`Could not reach Trino at ${settings.server} (is TRINO_SERVER right?)`, {
      cause: error,
    });
  }

  let page = await readPage(response, sql);
  let columns: TrinoColumn[] = [];
  const rows: TrinoRow[] = [];
  for (;;) {
    if (page.error !== undefined) {
      throw new TrinoQueryError(
        page.error.message ?? 'Trino query failed',
        page.error.errorName ?? 'UNKNOWN',
      );
    }
    columns = page.columns ?? columns;
    for (const values of page.data ?? []) {
      rows.push(Object.fromEntries(columns.map((column, i) => [column.name, values[i]])));
    }
    if (page.nextUri === undefined) return rows;
    page = await readPage(await fetch(page.nextUri, { headers }), sql);
  }
}
