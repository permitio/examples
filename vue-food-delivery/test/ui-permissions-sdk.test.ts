import { Permit } from 'permit-fe-sdk';
import { describe, expect, it } from 'vitest';
import { useTestServer } from '#test/server';

const server = useTestServer();

/** The checks the UI loads (UI_CHECKS in src/stores/abilities.ts). */
const CHECKS = [
  ['create', 'Meal'],
  ['read', 'Meal'],
  ['delete', 'Meal'],
  ['create', 'Order'],
  ['read', 'Order'],
  ['fulfill', 'Order'],
  ['assign-rider', 'Order'],
  ['deliver', 'Order'],
].map(([action = '', resource = '']) => ({ action, resource }));

/** The real UI Permissions SDK client, pointed at the in-process server's abilities endpoint. */
async function loadAs(user: string) {
  const permit = Permit({ loggedInUser: user, backendUrl: `${server.baseUrl}/api/abilities` });
  await permit.loadLocalStateBulk(CHECKS);
  return permit;
}

describe('the UI Permissions SDK against /api/abilities', () => {
  it('isolates simultaneous requests for two users', async () => {
    const [vendor, rider] = await Promise.all([loadAs('vendor1'), loadAs('rider1')]);
    expect(vendor.check('deliver', 'Order')).toBe(false);
    expect(rider.check('deliver', 'Order')).toBe(true);
    expect(rider.getCaslJson()).toHaveLength(CHECKS.length);
    expect(vendor.getCaslJson()).toHaveLength(CHECKS.length);
  });

  it('stores the answers the server gives for the user', async () => {
    const permit = await loadAs('rider1');

    expect(permit.check('deliver', 'Order', {})).toBe(true);
    expect(permit.check('read', 'Order', {})).toBe(true);
    expect(permit.check('fulfill', 'Order', {})).toBe(false);
    expect(permit.check('create', 'Meal', {})).toBe(false);
  });

  it('turns the answers into CASL rules', async () => {
    const permit = await loadAs('vendor1');
    const denied = permit
      .getCaslJson()
      .filter((rule) => rule.inverted)
      .map((rule) => `${rule.action} ${String(rule.subject)}`);

    expect(denied).toEqual(['create Order', 'assign-rider Order', 'deliver Order']);
  });
});
