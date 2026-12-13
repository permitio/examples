/**
 * Starts the server (`node src/server.ts`) against the mock PDP and sends it real HTTP requests:
 * one the policy allows and ones it denies. With E2E_BASE_URL set, such as `http://localhost:3000`,
 * it sends them to an app you started instead, such as the Compose one against your own PDP.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createMockPdp } from '#e2e/mock-pdp';

let baseUrl = process.env['E2E_BASE_URL']?.replace(/\/+$/, '') ?? '';
let pdp: Server | undefined;
let app: ChildProcess | undefined;

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function waitUntilUp(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if ((await fetch(url)).ok) return;
    } catch (err) {
      if (Date.now() >= deadline) throw new Error(`${url} did not answer`, { cause: err });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

beforeAll(async () => {
  if (baseUrl) return;
  pdp = createMockPdp();
  const pdpPort = await listen(pdp);
  const port = await freePort();
  app = spawn(process.execPath, ['src/server.ts'], {
    env: {
      PATH: process.env['PATH'] ?? '',
      PORT: String(port),
      HOST: '127.0.0.1',
      PERMIT_API_KEY: 'mock-pdp-placeholder',
      PERMIT_PDP_URL: `http://127.0.0.1:${pdpPort}`,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  baseUrl = `http://127.0.0.1:${port}`;
  await waitUntilUp(`${baseUrl}/post`, 15_000);
});

afterAll(async () => {
  if (app && app.exitCode === null) {
    app.kill();
    await once(app, 'exit');
  }
  await new Promise((resolve) => (pdp ? pdp.close(resolve) : resolve(undefined)));
});

async function send(method: string, path: string, user?: string, body?: object) {
  const headers: Record<string, string> = {};
  if (user !== undefined) headers['user'] = user;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

describe('the running server', () => {
  test('a public read answers without a user', async () => {
    expect(await send('GET', '/post')).toEqual({ status: 200, body: { hello: 'public' } });
  });

  test('allowed: a writer creates an unpublished post', async () => {
    const res = await send('POST', '/post', 'writer@permit-blog.app', { published: false });
    expect(res).toEqual({ status: 200, body: { hello: 'private' } });
  });

  test('denied: a writer creates an author, or publishes a post', async () => {
    const forbidden = { status: 403, body: { error: 'Forbidden' } };
    expect(await send('POST', '/author', 'writer@permit-blog.app')).toEqual(forbidden);
    const publish = await send('POST', '/post', 'writer@permit-blog.app', { published: true });
    expect(publish).toEqual(forbidden);
  });

  test('allowed: an approved writer publishes a post', async () => {
    const res = await send('POST', '/post', 'approved_writer@permit-blog.app', { published: true });
    expect(res.status).toBe(200);
  });

  test('a write without a user is a 401', async () => {
    const res = await send('DELETE', '/comment');
    expect(res).toEqual({ status: 401, body: { error: 'Unauthorized' } });
  });
});
