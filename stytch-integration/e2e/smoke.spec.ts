import { expect, type Locator, type Page, test } from '@playwright/test';
import { PORTS } from '#e2e/fixture';
import { MEMBERS } from '#mock/seed';

const STYTCH_URL = `http://127.0.0.1:${PORTS.stytch}`;
// A real PDP gets each change from Permit's API after a few seconds; the mock answers at once.
const PROPAGATION = { timeout: 30_000 };

const [alice, bob, carol, dave] = MEMBERS as [
  (typeof MEMBERS)[0],
  (typeof MEMBERS)[0],
  (typeof MEMBERS)[0],
  (typeof MEMBERS)[0],
];

/** The table row of a member, by its Permit user key (the Stytch member ID). */
const row = (page: Page, memberId: string) => page.locator(`#members tr[data-user="${memberId}"]`);
const decision = (r: Locator, action: string) => r.locator(`td[data-action="${action}"]`);

/** Fails the test on any console error, page error or failed request. */
function watchProblems(page: Page) {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url()}`));
  page.on('response', (res) => {
    if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return problems;
}

test.describe.serial('the sync, seen from the dashboard', () => {
  test("the mock Stytch's members arrive with the roles and decisions the policy gives", async ({
    page,
  }) => {
    const problems = watchProblems(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Stytch to Permit.io sync');

    const expected: [typeof alice, string, Record<string, 'Allowed' | 'Denied'>][] = [
      [alice, 'Acme Inc', { read: 'Allowed', edit: 'Allowed', delete: 'Allowed' }],
      [bob, 'Acme Inc', { read: 'Allowed', edit: 'Denied', delete: 'Denied' }],
      [carol, 'Acme Inc', { read: 'Allowed', edit: 'Allowed', delete: 'Denied' }],
      [dave, 'Globex', { read: 'Allowed', edit: 'Allowed', delete: 'Allowed' }],
    ];
    for (const [member, organization, decisions] of expected) {
      const r = row(page, member.member_id);
      await expect(r).toContainText(member.email_address, PROPAGATION);
      await expect(r).toContainText(organization);
      for (const role of member.roles) await expect(r).toContainText(role);
      for (const [action, answer] of Object.entries(decisions))
        await expect(decision(r, action)).toHaveText(answer, PROPAGATION);
    }
    await expect(page.locator('#deliveries li.ok')).toHaveCount(2 + MEMBERS.length);
    // `updated` when the environment had the user from an earlier run: the sync is idempotent.
    await expect(page.locator('#deliveries')).toContainText(/(created|updated) user bob@acme/);
    expect(problems).toEqual([]);
  });

  test('a role given in Stytch reaches Permit: Bob becomes an editor', async ({
    page,
    request,
  }) => {
    const problems = watchProblems(page);
    await page.goto('/');
    const r = row(page, bob.member_id);
    await expect(decision(r, 'edit')).toHaveText('Denied', PROPAGATION);

    const res = await request.put(`${STYTCH_URL}/mock/members/${bob.member_id}`, {
      data: { roles: ['stytch_member', 'editor'] },
    });
    expect(await res.json()).toMatchObject({ type: 'direct.member.update', status: 200 });

    await expect(decision(r, 'edit')).toHaveText('Allowed', PROPAGATION);
    await expect(decision(r, 'delete')).toHaveText('Denied');
    await expect(r).toContainText('editor');
    await expect(page.locator('#deliveries li').first()).toContainText('direct.member.update');
    expect(problems).toEqual([]);
  });

  test('a role taken away in Stytch leaves Permit: Dave is no longer an admin', async ({
    page,
    request,
  }) => {
    const problems = watchProblems(page);
    await page.goto('/');
    const r = row(page, dave.member_id);
    await expect(decision(r, 'delete')).toHaveText('Allowed', PROPAGATION);
    const res = await request.put(`${STYTCH_URL}/mock/members/${dave.member_id}`, {
      data: { roles: ['stytch_member'] },
    });
    expect(await res.json()).toMatchObject({ type: 'direct.member.update', status: 200 });
    await expect(decision(r, 'delete')).toHaveText('Denied', PROPAGATION);
    await expect(decision(r, 'edit')).toHaveText('Denied');
    await expect(decision(r, 'read')).toHaveText('Allowed');
    await expect(r).not.toContainText('stytch_admin');
    expect(problems).toEqual([]);
  });

  test('a member deleted in Stytch leaves Permit', async ({ page, request }) => {
    const problems = watchProblems(page);
    await page.goto('/');
    await expect(row(page, carol.member_id)).toBeVisible(PROPAGATION);
    const res = await request.delete(`${STYTCH_URL}/mock/members/${carol.member_id}`);
    expect(await res.json()).toMatchObject({ type: 'direct.member.delete', status: 200 });
    await expect(row(page, carol.member_id)).toHaveCount(0, PROPAGATION);
    await expect(page.locator('#deliveries li').first()).toContainText(
      `deleted user ${carol.member_id}`,
    );
    expect(problems).toEqual([]);
  });

  test('a forged webhook is refused and changes nothing', async ({ page, request }) => {
    const forged = await request.post(`http://127.0.0.1:${PORTS.app}/webhooks/stytch`, {
      headers: {
        'svix-id': 'msg_forged',
        'svix-timestamp': String(Math.floor(Date.now() / 1000)),
        'svix-signature': 'v1,Zm9yZ2Vk',
      },
      data: { action: 'DELETE', object_type: 'member', source: 'DIRECT', id: alice.member_id },
    });
    expect(forged.status()).toBe(401);

    const problems = watchProblems(page);
    await page.goto('/');
    const latest = page.locator('#deliveries li').first();
    await expect(latest).toHaveClass('failed');
    await expect(latest).toContainText('unsigned');
    await expect(latest).not.toContainText(alice.member_id);
    await expect(decision(row(page, alice.member_id), 'delete')).toHaveText('Allowed');
    expect(problems).toEqual([]);
  });

  test('the webhook port does not serve the dashboard', async ({ request }) => {
    const res = await request.get(`http://127.0.0.1:${PORTS.app}/api/members`);
    expect(res.status()).toBe(404);
  });
});
