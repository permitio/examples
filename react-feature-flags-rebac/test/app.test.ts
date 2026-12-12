import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtClient } from '#server/app';
import { createStore } from '#server/store';
import { useTestServer } from '#test/server';

const dist = mkdtempSync(join(tmpdir(), 'react-feature-flags-rebac-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><div id="root"></div>');
writeFileSync(join(dist, 'app.js'), 'console.log(1)');

const server = useTestServer(() => builtClient(dist));

describe('the built React app', () => {
  it('serves index.html for the React router paths, with a CSP', async () => {
    const { status, body, headers } = await server.request('GET', '/categories/finance');
    expect(status).toBe(200);
    expect(body).toContain('<div id="root">');
    expect(headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('serves the built files', async () => {
    const { status, body } = await server.request('GET', '/app.js');
    expect(status).toBe(200);
    expect(body).toBe('console.log(1)');
  });

  it('leaves /api to the API', async () => {
    const { status } = await server.request('GET', '/api/nope', { user: 'admin@example.com' });
    expect(status).toBe(404);
  });
});

describe('the store', () => {
  it('makes a document id from the name, with a random suffix', () => {
    const store = createStore();
    expect(store.newDocumentId('Q3 Plan: Draft!')).toMatch(/^q3_plan_draft_[0-9a-f]{6}$/);
    expect(store.newDocumentId('???')).toMatch(/^document_[0-9a-f]{6}$/);
    expect(store.newDocumentId('a b')).not.toBe(store.newDocumentId('a b'));
  });

  it('updates only the documents it has', () => {
    expect(createStore().update('nope', { name: 'x' })).toBeUndefined();
  });
});
