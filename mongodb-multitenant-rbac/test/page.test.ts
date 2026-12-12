import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { DEMO_COMPANIES, DEMO_PASSWORD, DEMO_USERS } from '#src/demo-data';

const read = (path: string) => readFile(new URL(`../public/${path}`, import.meta.url), 'utf8');

describe('the demo page', () => {
  it('offers a sign-in button for each demo user, with its company and role', async () => {
    const html = await read('index.html');
    const buttons = [
      ...html.matchAll(/data-email="([^"]+)">([^<]+)<\/button>\s*<span>([^<]+)<\/span>/g),
    ].map(([, email, name, label]) => ({ email, name, label }));
    const expected = DEMO_COMPANIES.flatMap((company) =>
      [{ user: company.admin, role: 'admin' }, ...company.members].map(({ user, role }) => ({
        email: user.email,
        name: user.username,
        label: `${company.name}, ${role}`,
      })),
    );
    expect(buttons).toEqual(expected);
    expect(buttons).toHaveLength(DEMO_USERS.length);
  });

  it("signs the demo users in with setup's password", async () => {
    const script = await read('app.js');
    expect(script).toContain(`export const DEMO_PASSWORD = '${DEMO_PASSWORD}';`);
  });
});
