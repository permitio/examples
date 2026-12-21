import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KICKSTART_CLIENT_ID } from '#src/config';
import { roleForEmail } from '#src/policy';

interface Request {
  method: string;
  url: string;
  body: Record<string, any>;
}

const kickstart = JSON.parse(
  readFileSync(new URL('../kickstart/kickstart.json', import.meta.url), 'utf8'),
) as { variables: Record<string, string>; requests: Request[] };
const find = (prefix: string) => kickstart.requests.filter((r) => r.url.startsWith(prefix));

describe('kickstart.json', () => {
  it('creates the application whose ID the app uses as its client ID', () => {
    expect(kickstart.variables['applicationId']).toBe(KICKSTART_CLIENT_ID);
    const [app] = find('/api/application/');
    expect(app?.body['application'].oauthConfiguration).toMatchObject({
      authorizedRedirectURLs: ['#{appUrl}/oauth-callback', '#{appUrl}/'],
      proofKeyForCodeExchangePolicy: 'Required',
      // The app's CSP forbids framing, so FusionAuth must not load the app in a logout iframe.
      logoutBehavior: 'RedirectOnly',
    });
  });

  it('turns on the user.create event and sends it to the webhook with the shared secret', () => {
    const [tenant] = find('/api/tenant/');
    expect(tenant?.body['tenant'].eventConfiguration.events['user.create'].enabled).toBe(true);
    const [webhook] = find('/api/webhook');
    expect(webhook?.body['webhook']).toMatchObject({
      eventsEnabled: { 'user.create': true },
      headers: { Authorization: 'Bearer #{webhookSecret}' },
    });
  });

  it('creates one demo user of each role, registered to the application', () => {
    const users = find('/api/user/registration/');
    expect(users.map((u) => roleForEmail(u.body['user'].email))).toEqual(['friend', 'stranger']);
    for (const user of users)
      expect(user.body['registration'].applicationId).toBe('#{applicationId}');
  });

  it('keeps every secret in the environment, not in the file', () => {
    for (const name of ['apiKey', 'clientSecret', 'webhookSecret', 'demoPassword'])
      expect(kickstart.variables[name]).toMatch(/^#\{ENV\.[A-Z_]+\}$/);
  });
});
