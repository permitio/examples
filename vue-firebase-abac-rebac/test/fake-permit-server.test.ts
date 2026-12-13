import type { AddressInfo } from 'node:net';
import { Permit } from 'permitio';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TENANT } from '#shared/demo';
import { createFakePermit } from '#e2e/fake-permit';

// The browser tests' stand-in for Permit, driven by the real permitio client, so the requests it
// answers are the ones the SDK sends.
let baseUrl: string;
let permit: Permit;
const server = createFakePermit();

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  permit = new Permit({ token: 'fake', pdp: baseUrl, apiUrl: baseUrl, log: { level: 'silent' } });
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const order = (key: string, cost?: number) => ({
  type: 'Order',
  key,
  tenant: TENANT,
  ...(cost === undefined ? {} : { attributes: { cost } }),
});

describe('the fake Permit', () => {
  it('answers RBAC checks from the roles of the demo users', async () => {
    expect(await permit.check('customer1', 'create', { type: 'Order', tenant: TENANT })).toBe(true);
    expect(await permit.check('vendor1', 'create', { type: 'Order', tenant: TENANT })).toBe(false);
    expect(await permit.check('stranger', 'read', { type: 'Meal', tenant: TENANT })).toBe(false);
  });

  it('answers ABAC checks from the attributes sent with them', async () => {
    const freeDelivery = (cost: number) =>
      permit.check('customer1', 'create-with-free-delivery', order('1', cost));
    const deliver = (rides: number, cost: number) =>
      permit.check({ key: 'rider1', attributes: { number_of_rides: rides } }, 'deliver', {
        type: 'Order',
        tenant: TENANT,
        attributes: { cost },
      });

    expect(await freeDelivery(499)).toBe(false);
    expect(await freeDelivery(500)).toBe(true);
    expect(await deliver(120, 280)).toBe(true);
    expect(await deliver(120, 520)).toBe(false);
    expect(await deliver(650, 520)).toBe(true);
  });

  it('answers ReBAC checks from the instance roles written through the API', async () => {
    await permit.api.resourceInstances.create({ key: '7', resource: 'Order', tenant: TENANT });
    await permit.api.roleAssignments.assign({
      user: 'vendor2',
      role: 'Vendor',
      resource_instance: 'Order:7',
      tenant: TENANT,
    });

    expect(await permit.check('vendor2', 'fulfill', order('7'))).toBe(true);
    expect(await permit.check('vendor1', 'fulfill', order('7'))).toBe(false);

    await permit.api.resourceInstances.delete('Order:7');
    expect(await permit.check('vendor2', 'fulfill', order('7'))).toBe(false);
  });

  it('answers 409 for an instance that exists', async () => {
    await permit.api.resourceInstances.create({ key: '8', resource: 'Order', tenant: TENANT });

    await expect(
      permit.api.resourceInstances.create({ key: '8', resource: 'Order', tenant: TENANT }),
    ).rejects.toMatchObject({ response: { status: 409 } });
  });

  it('fails a call it does not implement, instead of pretending', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await fetch(`${baseUrl}/v2/facts/p/e/tenants`, { method: 'POST' });

    expect(response.status).toBe(501);
    expect(log).toHaveBeenCalledWith('fake-permit: no answer for POST /v2/facts/p/e/tenants');
    log.mockRestore();
  });
});
