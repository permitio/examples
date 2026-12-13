import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { createApp } from '#backend/app';
import { createStore, type Store } from '#backend/store';
import { asClient, asVerifier, fakeAuth, fakePermit, type FakePermit } from '#test/fake-permit';

export interface TestServer {
  auth: ReturnType<typeof fakeAuth>;
  permit: FakePermit;
  store: Store;
  /** Where the server listens, as http://127.0.0.1:<port>. */
  baseUrl: string;
  /**
   * Calls the server signed in as `user` (with the fake ID token `test:<user>`), or with `token` as
   * the Bearer token; with neither, sends no Authorization header.
   */
  request(
    method: string,
    path: string,
    options?: { user?: string; token?: string; body?: unknown; rawBody?: string },
  ): Promise<{ status: number; body: unknown }>;
}

/**
 * Serves the app in-process on a free port, with fake Firebase Auth and Permit clients and a store
 * in a fresh temporary directory, for each test of the file that calls it.
 */
export function useTestServer(staticDir?: string): TestServer {
  const server = {} as TestServer;
  let close: () => Promise<void>;

  beforeEach(async () => {
    server.auth = fakeAuth();
    server.permit = fakePermit();
    server.store = createStore(mkdtempSync(join(tmpdir(), 'vue-firebase-')));
    const app = createApp({
      auth: asVerifier(server.auth),
      permit: asClient(server.permit),
      store: server.store,
      ...(staticDir === undefined ? {} : { staticDir }),
    });
    const listening = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const http = app.listen(0, '127.0.0.1', () => resolve(http));
    });
    server.baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
    close = () => new Promise((resolve) => listening.close(() => resolve()));
  });

  afterEach(() => close());

  server.request = async (method, path, { user, token, body, rawBody } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const bearer = token ?? (user === undefined ? undefined : `test:${user}`);
    if (bearer !== undefined) headers['authorization'] = `Bearer ${bearer}`;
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
      // Not JSON (the HTML of the Vue app): the test reads it as text.
    }
    return { status: response.status, body: parsed };
  };

  return server;
}
