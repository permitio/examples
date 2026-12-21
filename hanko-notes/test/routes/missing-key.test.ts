import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as syncUser } from '@/app/api/permit/route';
import { GET } from '@/app/api/notes/route';
import { body, request, signedIn } from '#test/http';
import { permitFake } from '#test/permit-fake';

// This file's module graph never sees a Permit API key, so the app's Permit client is never made.
beforeEach(() => {
  vi.stubEnv('PERMIT_API_KEY', '');
});

const configError = {
  error: 'ConfigError',
  message:
    "PERMIT_API_KEY is not set. Copy .env.example to .env and add your Permit environment's " +
    'API key.',
};

describe('without PERMIT_API_KEY', () => {
  it('answers a permission check with the configuration error', async () => {
    const response = await GET(request('/api/notes', { cookie: await signedIn('alice') }));
    expect(response.status).toBe(503);
    expect(await body(response)).toEqual(configError);
    expect(permitFake.check).not.toHaveBeenCalled();
  });

  it('answers the user sync with the configuration error', async () => {
    const cookie = await signedIn('alice');
    const response = await syncUser(request('/api/permit', { method: 'POST', cookie }));
    expect(response.status).toBe(503);
    expect(await body(response)).toEqual(configError);
    expect(permitFake.api.users.get).not.toHaveBeenCalled();
  });
});
