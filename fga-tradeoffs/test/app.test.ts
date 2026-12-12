import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '#src/app';
import type { Approach, RunResult } from '#src/approaches';
import { loadDataset } from '#src/data';
import { escapeHtml } from '#src/page';

const data = loadDataset();
const EXPECTED = [true, false, false, false, true, true];

function resultFor(approach: Approach, allowed = EXPECTED): RunResult {
  return {
    id: approach.id,
    decisions: allowed.map((a, i) => ({
      allowed: a,
      questions: [{ label: `visit ${data.Visit[i]?.appointment_id}`, allowed: a }],
    })),
    clearWrites: 0,
    syncWrites: 10,
    pdpRequests: 6,
    syncMs: 1200,
    checkMs: 7,
  };
}

let server: Server | undefined;
afterEach(() => server?.close());

async function start(run: (approach: Approach) => Promise<RunResult>) {
  const ran: string[] = [];
  server = createServer(
    createApp({
      data,
      log: () => {},
      run: async (approach) => {
        ran.push(approach.id);
        return run(approach);
      },
    }),
  );
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const request = (path: string, method = 'GET') =>
    fetch(`${base}${path}`, { method, redirect: 'manual' });
  return { ran, request };
}

describe('the page', () => {
  it('shows the visits, the rule and no results before a run', async () => {
    const { request } = await start(async (a) => resultFor(a));
    const response = await request('/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    const html = await response.text();
    expect(html).toContain('<title>Fine-grained authorization tradeoffs</title>');
    expect(html.match(/<td class="none">not run<\/td>/g)).toHaveLength(24);
    expect(html.match(/Not run yet\./g)).toHaveLength(4);
    expect(html).toContain('999999</code> <span class="no">not advertised</span>');
  });

  it('runs all four in order and shows their answers', async () => {
    const { ran, request } = await start(async (a) => resultFor(a));
    const response = await request('/run', 'POST');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/#results');
    expect(ran).toEqual(['flat', 'custom-rego', 'graph', 'foreign-key']);
    const html = await (await request('/')).text();
    expect(html).not.toContain('not run');
    // Three allowed visits in the visits table, in the results table's rule column and in each
    // approach's column, and in each approach's card.
    expect(html.match(/class="allow">Allowed/g)).toHaveLength(3 + 3 + 3 * 4 + 3 * 4);
    expect(html).toContain('<td class="num">1.2 s</td>');
  });

  it('runs one approach and returns to its card', async () => {
    const { ran, request } = await start(async (a) => resultFor(a));
    const response = await request('/run/graph', 'POST');
    expect(response.headers.get('location')).toBe('/#graph');
    expect(ran).toEqual(['graph']);
  });

  it("shows an approach's error in its card and carries on with the next one", async () => {
    const { ran, request } = await start(async (a) => {
      if (a.id === 'custom-rego') throw new Error('OPA said <no>');
      return resultFor(a);
    });
    await request('/run', 'POST');
    expect(ran).toHaveLength(4);
    const html = await (await request('/')).text();
    expect(html).toContain(`<p class="error">${escapeHtml('OPA said <no>')}</p>`);
  });

  it('refuses a second run while one is in progress', async () => {
    let finish: () => void = () => {};
    const { request } = await start(
      (a) => new Promise((resolve) => (finish = () => resolve(resultFor(a)))),
    );
    const first = request('/run/flat', 'POST');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await request('/run', 'POST');
    expect(second.status).toBe(409);
    expect(await second.text()).toContain('Another run is in progress');
    const api = await request('/api/run/graph', 'POST');
    expect(api.status).toBe(409);
    finish();
    expect((await first).status).toBe(303);
  });
});

describe('the JSON API', () => {
  it('runs one approach and returns its result', async () => {
    const { request } = await start(async (a) =>
      resultFor(a, [true, true, true, true, true, true]),
    );
    const response = await request('/api/run/foreign-key', 'POST');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; kind: string; result: RunResult };
    expect(body.id).toBe('foreign-key');
    expect(body.kind).toBe('result');
    expect(body.result.decisions.every((d) => d.allowed)).toBe(true);
  });

  it('returns 502 with the message when the run fails', async () => {
    const { request } = await start(async () => {
      throw new Error('PDP down');
    });
    const response = await request('/api/run/flat', 'POST');
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ id: 'flat', kind: 'error', message: 'PDP down' });
  });

  it('lists the latest results, with nothing for approaches not run', async () => {
    const { request } = await start(async (a) => resultFor(a));
    await request('/api/run/flat', 'POST');
    const body = (await (await request('/api/results')).json()) as { id: string; kind?: string }[];
    expect(body.map((r) => [r.id, r.kind])).toEqual([
      ['flat', 'result'],
      ['custom-rego', undefined],
      ['graph', undefined],
      ['foreign-key', undefined],
    ]);
  });

  it('names the approaches for an unknown one', async () => {
    const { ran, request } = await start(async (a) => resultFor(a));
    for (const path of ['/api/run/nope', '/run/nope']) {
      const response = await request(path, 'POST');
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: 'Unknown approach nope. Use one of: flat, custom-rego, graph, foreign-key.',
      });
    }
    expect(ran).toEqual([]);
  });

  it('answers 404 for other routes and methods', async () => {
    const { request } = await start(async (a) => resultFor(a));
    expect((await request('/run')).status).toBe(404);
    expect((await request('/missing')).status).toBe(404);
    expect((await request('/healthz')).status).toBe(200);
  });
});
