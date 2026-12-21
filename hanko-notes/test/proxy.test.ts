import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { proxy } from '@/proxy';
import { request, signedIn } from '#test/http';

let saved: string | undefined;

beforeEach(() => {
  saved = process.env['HANKO_API_URL'];
});

afterEach(() => {
  if (saved !== undefined) process.env['HANKO_API_URL'] = saved;
});

describe('proxy', () => {
  it('sends visitors without a session to the login page', async () => {
    const response = await proxy(request('/notes'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost:3000/auth/login');
  });

  it('lets signed-in users through', async () => {
    const response = await proxy(request('/notes', { cookie: await signedIn('user-1') }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('shows the login page to visitors without a session', async () => {
    const response = await proxy(request('/auth/login'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('sends signed-in users from the login page to the app', async () => {
    const response = await proxy(request('/auth/login', { cookie: await signedIn('user-1') }));
    expect(response.headers.get('location')).toBe('http://localhost:3000/');
  });

  it('shows the configuration error when HANKO_API_URL is not set', async () => {
    delete process.env['HANKO_API_URL'];
    const response = await proxy(request('/notes'));
    expect(response.headers.get('x-middleware-rewrite')).toBe('http://localhost:3000/config-error');
  });
});
