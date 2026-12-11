import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { useTestServer } from '#test/server';

const staticDir = mkdtempSync(join(tmpdir(), 'vue-food-delivery-dist-'));
writeFileSync(join(staticDir, 'index.html'), '<div id="app"></div>');

const server = useTestServer(staticDir);

describe('the app', () => {
  it('serves the Vue app for its client-side routes', async () => {
    const { status, body } = await server.request('GET', '/vendor');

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
