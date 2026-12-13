import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';

import {
  type Approach,
  type ApproachId,
  APPROACHES,
  findApproach,
  type RunResult,
} from '#src/approaches';
import type { Dataset } from '#src/data';
import { type Outcome, renderPage } from '#src/page';

export interface AppDeps {
  data: Dataset;
  /** Runs one approach against Permit (runApproach with the app's clients). */
  run: (approach: Approach) => Promise<RunResult>;
  log?: (line: string) => void;
}

/** The approaches share one Permit environment, so the app runs one at a time. */
class Busy extends Error {
  override name = 'Busy';
}

const BUSY_MESSAGE = 'Another run is in progress. Wait for it to finish, then try again.';

/**
 * The web app: the demo page, the forms that run the approaches, and a JSON API that does the same
 * for scripts and agents.
 *
 * - `GET /`: the page, with the latest result of each approach.
 * - `POST /run` and `POST /run/<id>`: run all four approaches or one, then redirect to the page.
 * - `GET /api/results`: the latest results as JSON.
 * - `POST /api/run/<id>`: run one approach and return its result as JSON.
 * - `GET /healthz`: 200 once the app is listening.
 */
export function createApp({ data, run, log = console.log }: AppDeps): RequestListener {
  const outcomes = new Map<ApproachId, Outcome>();
  let running = false;

  async function runAll(approaches: readonly Approach[]): Promise<void> {
    if (running) throw new Busy(BUSY_MESSAGE);
    running = true;
    try {
      for (const approach of approaches) {
        try {
          const result = await run(approach);
          outcomes.set(approach.id, { kind: 'result', result });
          log(`${approach.id}: ${result.decisions.map((d) => (d.allowed ? 1 : 0)).join('')}`);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          outcomes.set(approach.id, { kind: 'error', message });
          log(`${approach.id} failed: ${message}`);
        }
      }
    } finally {
      running = false;
    }
  }

  const send = (res: ServerResponse, status: number, type: string, body: string) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
  };
  const json = (res: ServerResponse, status: number, body: unknown) =>
    send(res, status, 'application/json', JSON.stringify(body));
  const page = (res: ServerResponse, status: number, notice?: string) =>
    send(
      res,
      status,
      'text/html; charset=utf-8',
      renderPage({ data, approaches: APPROACHES, outcomes, ...(notice ? { notice } : {}) }),
    );
  const resultsJson = () =>
    APPROACHES.map((approach) => ({ id: approach.id, ...outcomes.get(approach.id) }));

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';

    if (method === 'GET' && pathname === '/') return page(res, 200);
    if (method === 'GET' && pathname === '/healthz') return json(res, 200, { status: 'ok' });
    if (method === 'GET' && pathname === '/api/results') return json(res, 200, resultsJson());

    const form = /^\/run(?:\/([a-z-]+))?$/.exec(pathname);
    const api = /^\/api\/run\/([a-z-]+)$/.exec(pathname);
    if (method === 'POST' && (form || api)) {
      const id = (form ?? api)?.[1];
      const approach = id === undefined ? undefined : findApproach(id);
      if (id !== undefined && approach === undefined) {
        const known = APPROACHES.map((a) => a.id).join(', ');
        return json(res, 404, { error: `Unknown approach ${id}. Use one of: ${known}.` });
      }
      if (api && approach) {
        try {
          await runAll([approach]);
        } catch (err) {
          if (err instanceof Busy) return json(res, 409, { error: err.message });
          throw err;
        }
        const outcome = outcomes.get(approach.id);
        return json(res, outcome?.kind === 'error' ? 502 : 200, { id: approach.id, ...outcome });
      }
      try {
        await runAll(approach ? [approach] : APPROACHES);
      } catch (err) {
        if (err instanceof Busy) return page(res, 409, err.message);
        throw err;
      }
      res.writeHead(303, { location: `/#${approach?.id ?? 'results'}` }).end();
      return;
    }
    json(res, 404, { error: `Not found: ${method} ${pathname}` });
  }

  return (req, res) => {
    handle(req, res).catch((err: unknown) => {
      log(`Unexpected error on ${req.method} ${req.url}: ${String(err)}`);
      if (!res.headersSent) json(res, 500, { error: 'Internal error' });
    });
  };
}
