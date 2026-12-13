import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { DEMO_USERS } from '#shared/demo';
import { createApp } from '#backend/app';
import { createStore, type Store } from '#backend/database';
import type { TokenVerifier } from '#backend/middleware/authentication';
import { asClient, fakePermit, type FakePermit } from '#test/fake-permit';

/**
 * Accepts the token `token-<uid>` for a demo user, or for any other uid (a new Google user), as the
 * Firebase Admin SDK would accept that user's ID token. Anything else is rejected.
 */
export const fakeVerifier: TokenVerifier = {
  async verifyIdToken(token) {
    const uid = /^token-([\w-]+)$/.exec(token)?.[1];
    if (uid === undefined) throw new Error('Decoding Firebase ID token failed.');
    const demo = DEMO_USERS.find((user) => user.uid === uid);
    return { uid, email: demo?.email ?? `${uid}@gmail.test`, name: demo?.name ?? uid };
  },
};

export interface TestServer {
  permit: FakePermit;
  store: Store;
  /** Where the server listens, as http://127.0.0.1:<port>. */
  baseUrl: string;
  /** Calls the server as `user` (with `token-<user>` as the ID token; none when undefined). */
  request(
    method: string,
    path: string,
    options?: { user?: string; token?: string; body?: unknown; rawBody?: string },
  ): Promise<{ status: number; body: unknown }>;
}

/**
 * Serves the app in-process on a free port, with a fake Permit client, a fake token verifier and a
 * store in a fresh temporary directory, for each test of the file that calls it.
 */
export function useTestServer(staticDir?: string): TestServer {
  const server = {} as TestServer;
  let close: () => Promise<void>;

  beforeEach(async () => {
    server.permit = fakePermit();
    server.store = createStore(mkdtempSync(join(tmpdir(), 'vue-firebase-abac-rebac-')));
    const app = createApp({
      permit: asClient(server.permit),
      verifier: fakeVerifier,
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
    const idToken = token ?? (user === undefined ? undefined : `token-${user}`);
    if (idToken !== undefined) headers['authorization'] = `Bearer ${idToken}`;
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
