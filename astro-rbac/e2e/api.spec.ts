/**
 * End-to-end test of the server: the built app's API route and read check, over HTTP, against the
 * mock PDP. Each role gets the decisions the README's policy table lists.
 */
import { expect, test } from '@playwright/test';
import { setPdpMode } from '#e2e/pdp';

const DECISIONS = {
  admin: { read: 'permitted', update: 'permitted', delete: 'permitted' },
  employee: { read: 'permitted', update: 'not-permitted', delete: 'not-permitted' },
  'no-role': { read: 'not-permitted', update: 'not-permitted', delete: 'not-permitted' },
} as const;

for (const [mode, decisions] of Object.entries(DECISIONS)) {
  test(`${mode}: the API answers what the policy says`, async ({ request }) => {
    await setPdpMode(mode as keyof typeof DECISIONS);
    for (const [operation, status] of Object.entries(decisions)) {
      const response = await request.get(`/api/getPermissions.json?operation=${operation}`);
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ status, user: 'blog-user', operation });
    }
  });
}

test('the API ignores a user key in the request', async ({ request }) => {
  await setPdpMode('employee');
  const response = await request.get('/api/getPermissions.json?operation=delete&id=admin');
  expect(await response.json()).toEqual({
    status: 'not-permitted',
    user: 'blog-user',
    operation: 'delete',
  });
});

test('the API answers 400 for an operation the policy lacks', async ({ request }) => {
  await setPdpMode('admin');
  const response = await request.get('/api/getPermissions.json?operation=create');
  expect(response.status()).toBe(400);
});

test('pages render only for a user who may read blogs', async ({ request }) => {
  await setPdpMode('employee');
  for (const path of ['/', '/blog/first', '/blog/fourth']) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  await setPdpMode('no-role');
  for (const path of ['/', '/blog/first']) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(403);
    expect(await response.text()).toContain('Permit does not let blog-user read blogs');
  }
  expect((await request.get('/images/akin-cakiner-9cIkK-hLD9k-unsplash.jpg')).status()).toBe(200);
});

test('a PDP that fails gives 502, not a decision', async ({ request }) => {
  await setPdpMode('error');
  expect((await request.get('/api/getPermissions.json?operation=read')).status()).toBe(502);
  expect((await request.get('/')).status()).toBe(502);
  await setPdpMode('employee');
});
