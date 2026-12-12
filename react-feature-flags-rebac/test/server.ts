import type { AddressInfo } from 'node:net';
import type { RequestHandler } from 'express';
import { afterEach, beforeEach } from 'vitest';
import { createApp } from '#server/app';
import { createStore, type Store } from '#server/store';
import { asClient, fakePermit, type FakePermit } from '#test/fake-permit';

export interface TestServer {
  permit: FakePermit;
  store: Store;
  /** Where the server listens, as http://127.0.0.1:<port>. */
  baseUrl: string;
  /** Calls the server as `user` (no `user-id` header when it is undefined). */
  request(
    method: string,
    path: string,
    options?: { user?: string; body?: unknown; rawBody?: string },
  ): Promise<{ status: number; body: unknown; headers: Headers }>;
}

/**
 * Serves the app in-process on a free port, with a fake Permit client and a fresh store, for each
 * test of the file that calls it. The API waits at most 300 ms for the fake PDP to sync.
 */
export function useTestServer(client?: () => RequestHandler): TestServer {
  const server = {} as TestServer;
  let close: () => Promise<void>;

  beforeEach(async () => {
    server.permit = fakePermit();
    server.store = createStore();
    const app = createApp({
      permit: asClient(server.permit),
      store: server.store,
      wait: { timeoutMs: 300, intervalMs: 20 },
      ...(client === undefined ? {} : { client: client() }),
    });
    const listening = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const http = app.listen(0, '127.0.0.1', () => resolve(http));
    });
    server.baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
    close = () => new Promise((resolve) => listening.close(() => resolve()));
  });

  afterEach(() => close());

  server.request = async (method, path, { user, body, rawBody } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user !== undefined) headers['user-id'] = user;
    const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    const response = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers,
      ...(payload === undefined ? {} : { body: payload }),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Not JSON (the HTML of the React app): the test reads it as text.
    }
    return { status: response.status, body: parsed, headers: response.headers };
  };

  return server;
}
