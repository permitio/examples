import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { useTestServer } from '#test/server';

const staticDir = mkdtempSync(join(tmpdir(), 'vue-firebase-abac-rebac-dist-'));
writeFileSync(join(staticDir, 'index.html'), '<div id="app"></div>');

const server = useTestServer(staticDir);

describe('the app', () => {
  it('serves the Vue app for its client-side routes, without a token', async () => {
    const { status, body } = await server.request('GET', '/sign-in');

    expect(status).toBe(200);
    expect(body).toBe('<div id="app"></div>');
  });

  it('answers an unknown API route with a JSON 404, not the Vue app', async () => {
    const response = await server.request('GET', '/api/nope', { user: 'admin1' });

    expect(response).toEqual({
      status: 404,
      body: { success: false, message: 'No API route GET /nope' },
    });
  });

  it('answers a body that is not JSON with a 400', async () => {
    const response = await server.request('POST', '/api/meals', {
      user: 'vendor1',
      rawBody: '{"name":',
    });

    expect(response).toEqual({
      status: 400,
      body: { success: false, message: 'The request body is not valid JSON.' },
    });
  });

  it('answers an unexpected error with a 500 and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.store.read = () => {
      throw new SyntaxError('Unexpected end of JSON input');
    };

    const response = await server.request('GET', '/api/meals', { user: 'admin1' });

    expect(response).toEqual({
      status: 500,
      body: { success: false, message: 'Internal server error' },
    });
    expect(log).toHaveBeenCalledWith(expect.any(SyntaxError));
    log.mockRestore();
  });
});
