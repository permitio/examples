import { describe, expect, it, vi } from 'vitest';
import { TENANT } from '#shared/demo';
import type { Order } from '#shared/types';
import { MAX_ORDERS } from '#backend/store';
import { apiError } from '#test/fake-permit';
import { useTestServer } from '#test/server';

const server = useTestServer();

/** 2 Margherita pizzas and a garlic bread from vendor1: 280, under the free-delivery cost. */
const SMALL_ORDER = [
  { id: 'margherita-pizza', quantity: 2 },
  { id: 'garlic-bread', quantity: 1 },
];
/** A party pizza box from vendor1: 520, a free-delivery order. */
const LARGE_ORDER = [{ id: 'party-pizza-box', quantity: 1 }];

const placeOrder = async (meals = SMALL_ORDER, user = 'customer1') => {
  const { status, body } = await server.request('POST', '/api/orders', { user, body: { meals } });
  expect(status).toBe(201);
  return (body as { data: Order }).data;
};

const act = (id: number, action: string, user: string, body?: unknown) =>
  server.request('POST', `/api/order/${id}/${action}`, { user, body });

describe('POST /api/orders', () => {
  it('prices the order from the menu, records its people, and charges delivery', async () => {
    const order = await placeOrder();

    expect(order).toMatchObject({
      id: 1,
      totalPrice: 280,
      deliveryFee: 50,
      grandTotal: 330,
      customer: 'customer1',
      vendor: 'vendor1',
    });
    expect(order.meals.map(({ id, price, quantity }) => ({ id, price, quantity }))).toEqual([
      { id: 'margherita-pizza', price: 120, quantity: 2 },
      { id: 'garlic-bread', price: 40, quantity: 1 },
    ]);
    expect(server.permit.check).toHaveBeenCalledWith('customer1', 'create', {
      type: 'Order',
      tenant: TENANT,
    });
  });

  it('asks Permit about free delivery with the cost, and waives the fee from 500', async () => {
    const small = await placeOrder();
    const large = await placeOrder(LARGE_ORDER);

    expect(server.permit.check).toHaveBeenCalledWith('customer1', 'create-with-free-delivery', {
      type: 'Order',
      tenant: TENANT,
      attributes: { cost: 520 },
    });
    expect(small.deliveryFee).toBe(50);
    expect(large).toMatchObject({ totalPrice: 520, deliveryFee: 0, grandTotal: 520 });
  });

  it('gives an admin free delivery on a large order too', async () => {
    const order = await placeOrder(LARGE_ORDER, 'admin1');

    expect(order.deliveryFee).toBe(0);
  });

  it('charges delivery when Permit denies free delivery', async () => {
    server.permit.check.mockImplementation(async (_user, action) => action === 'create');

    const order = await placeOrder(LARGE_ORDER);

    expect(order.deliveryFee).toBe(50);
  });

  it("registers the order in Permit and makes the meals' vendor its Order#Vendor", async () => {
    const { id } = await placeOrder();

    expect(server.permit.api.resourceInstances.create).toHaveBeenCalledWith({
      key: String(id),
      resource: 'Order',
      tenant: TENANT,
    });
    expect(server.permit.api.roleAssignments.assign).toHaveBeenCalledWith({
      user: 'vendor1',
      role: 'Vendor',
      resource_instance: `Order:${id}`,
      tenant: TENANT,
    });
  });

  it('replaces an instance left in Permit from before the data was reset', async () => {
    server.permit.model.createInstance('Order', '1');
    server.permit.model.assign({ user: 'vendor2', role: 'Vendor', resource_instance: 'Order:1' });

    await placeOrder();

    expect(server.permit.api.resourceInstances.delete).toHaveBeenCalledWith('Order:1');
    expect(server.permit.model.instanceRoles).toEqual(new Set(['vendor1|Vendor|Order:1']));
  });

  it('answers 502 and stores nothing when Permit cannot register the order', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.permit.api.resourceInstances.create.mockRejectedValueOnce(apiError(500));

    const response = await server.request('POST', '/api/orders', {
      user: 'customer1',
      body: { meals: SMALL_ORDER },
    });

    expect(response).toEqual({
      status: 502,
      body: { success: false, message: 'Permit could not register order 1.' },
    });
    expect(server.store.read().orders).toEqual([]);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('answers 502 when Permit cannot assign the vendor', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.permit.api.roleAssignments.assign.mockRejectedValueOnce(apiError(500));

    const { status, body } = await server.request('POST', '/api/orders', {
      user: 'customer1',
      body: { meals: SMALL_ORDER },
    });

    expect(status).toBe(502);
    expect(body).toEqual({
      success: false,
      message: 'Permit could not make vendor1 the vendor of order 1.',
    });
    log.mockRestore();
  });

  it('denies a vendor, and writes nothing to Permit', async () => {
    const { status } = await server.request('POST', '/api/orders', {
      user: 'vendor1',
      body: { meals: SMALL_ORDER },
    });

    expect(status).toBe(403);
    expect(server.store.read().orders).toEqual([]);
    expect(server.permit.api.resourceInstances.create).not.toHaveBeenCalled();
  });

  it('rejects a meal that is not on the menu', async () => {
    const response = await server.request('POST', '/api/orders', {
      user: 'customer1',
      body: { meals: [{ id: 'sushi', quantity: 1 }] },
    });

    expect(response).toEqual({
      status: 400,
      body: { success: false, message: 'Meal sushi is not on the menu' },
    });
  });

  it('rejects meals from two vendors in one order', async () => {
    const { status, body } = await server.request('POST', '/api/orders', {
      user: 'customer1',
      body: {
        meals: [
          { id: 'mixed-grill', quantity: 1 },
          { id: 'garlic-bread', quantity: 1 },
        ],
      },
    });

    expect(status).toBe(400);
    expect(body).toEqual({ success: false, message: 'Order from one vendor at a time.' });
  });

  it.each([
    [{ meals: [] }, 'An order needs 1 to 20 meals.'],
    [{}, 'An order needs 1 to 20 meals.'],
    [{ meals: [{ id: 'garlic-bread', quantity: 0 }] }, 'The quantity must be 1 to 99.'],
    [
      { meals: [{ id: 'garlic-bread', quantity: 1.5 }] },
      'Each order line needs a whole-number quantity.',
    ],
    [{ meals: [{ quantity: 1 }] }, 'Each order line needs a meal id.'],
  ])('rejects %j with a 400', async (body, message) => {
    const response = await server.request('POST', '/api/orders', { user: 'customer1', body });

    expect(response).toEqual({ status: 400, body: { success: false, message } });
  });

  it(`keeps the newest ${MAX_ORDERS} orders, and deletes the dropped one in Permit`, async () => {
    server.store.update((data) => {
      data.orders = Array.from({ length: MAX_ORDERS }, (_, index) => ({
        id: MAX_ORDERS - index,
        meals: [],
        totalPrice: 0,
        deliveryFee: 50,
        grandTotal: 50,
        orderTime: '2026-12-01T00:00:00.000Z',
        vendor: 'vendor1',
        customer: 'customer1',
      }));
      data.nextOrderId = MAX_ORDERS + 1;
    });

    await placeOrder();

    const ids = server.store.read().orders.map((order) => order.id);
    expect(ids).toHaveLength(MAX_ORDERS);
    expect(ids[0]).toBe(MAX_ORDERS + 1);
    expect(ids).not.toContain(1);
    expect(server.permit.api.resourceInstances.delete).toHaveBeenCalledWith('Order:1');
  });
});

describe('GET /api/orders', () => {
  it('lists the orders, newest first, for a rider', async () => {
    await placeOrder();
    await placeOrder();

    const { status, body } = await server.request('GET', '/api/orders', { user: 'rider1' });

    expect(status).toBe(200);
    expect((body as { data: Order[] }).data.map((order) => order.id)).toEqual([2, 1]);
  });

  it('denies a signed-in user who has no role in Permit', async () => {
    const { status } = await server.request('GET', '/api/orders', { user: 'new-google-user' });

    expect(status).toBe(403);
  });
});

describe('POST /api/order/:id/fulfill (ReBAC)', () => {
  it("lets the order's vendor fulfill it once, asking Permit about this order", async () => {
    const { id } = await placeOrder();

    const first = await act(id, 'fulfill', 'vendor1');
    const again = await act(id, 'fulfill', 'vendor1');

    expect(server.permit.check).toHaveBeenCalledWith({ key: 'vendor1' }, 'fulfill', {
      type: 'Order',
      key: String(id),
      tenant: TENANT,
    });
    expect(first.status).toBe(200);
    expect((first.body as { data: Order }).data.fulfilledTime).toEqual(expect.any(String));
    expect(again).toEqual({
      status: 409,
      body: { success: false, message: `Order ${id} is already fulfilled` },
    });
  });

  it('denies another vendor', async () => {
    const { id } = await placeOrder();

    const response = await act(id, 'fulfill', 'vendor2');

    expect(response).toEqual({
      status: 403,
      body: { success: false, message: `Only the vendor of order ${id}'s meals may fulfill it.` },
    });
    expect(server.store.read().orders[0]?.fulfilledTime).toBeUndefined();
  });

  it('lets an admin fulfill any order, and denies a rider', async () => {
    const { id } = await placeOrder();

    expect((await act(id, 'fulfill', 'rider1')).status).toBe(403);
    expect((await act(id, 'fulfill', 'admin1')).status).toBe(200);
  });

  it('answers 404 for an order that does not exist and 400 for an invalid id', async () => {
    const missing = await act(42, 'fulfill', 'vendor1');
    const invalid = await server.request('POST', '/api/order/abc/fulfill', { user: 'vendor1' });

    expect(missing).toEqual({
      status: 404,
      body: { success: false, message: 'Order 42 not found' },
    });
    expect(invalid.status).toBe(400);
  });
});

describe('POST /api/order/:id/assign-rider', () => {
  it('lets an admin assign a rider, recording who assigned whom', async () => {
    const { id } = await placeOrder();

    const { status, body } = await act(id, 'assign-rider', 'admin1', { rider: 'rider1' });

    expect(status).toBe(200);
    expect((body as { data: Order }).data).toMatchObject({
      admin: 'admin1',
      rider: 'rider1',
      riderAssignedTime: expect.any(String),
    });
  });

  it('denies a vendor, before looking for the order', async () => {
    const { status } = await act(42, 'assign-rider', 'vendor1', { rider: 'rider1' });

    expect(status).toBe(403);
  });

  it('refuses a second rider for the same order', async () => {
    const { id } = await placeOrder();

    await act(id, 'assign-rider', 'admin1', { rider: 'rider1' });
    const { status } = await act(id, 'assign-rider', 'admin1', { rider: 'rider2' });

    expect(status).toBe(409);
  });

  it('rejects an assignment without a valid rider key', async () => {
    const { id } = await placeOrder();

    const { status } = await act(id, 'assign-rider', 'admin1', { rider: '' });

    expect(status).toBe(400);
  });
});

describe('POST /api/order/:id/deliver (ABAC)', () => {
  it("sends the rider's rides and the order's cost, and counts the delivery", async () => {
    const { id } = await placeOrder();

    const delivered = await act(id, 'deliver', 'rider1');
    const again = await act(id, 'deliver', 'rider1');

    expect(server.permit.check).toHaveBeenCalledWith(
      { key: 'rider1', attributes: { number_of_rides: 120 } },
      'deliver',
      { type: 'Order', tenant: TENANT, attributes: { cost: 280 } },
    );
    expect(delivered.status).toBe(200);
    expect(again.status).toBe(409);
    expect(server.store.read().rides['rider1']).toBe(121);
  });

  it('denies a rider with fewer than 500 rides a free-delivery order', async () => {
    const { id } = await placeOrder(LARGE_ORDER);

    const response = await act(id, 'deliver', 'rider1');

    expect(response).toEqual({
      status: 403,
      body: {
        success: false,
        message:
          'Only riders with 500 or more rides may deliver a free-delivery order. You have 120.',
      },
    });
  });

  it('lets a rider with 500 or more rides deliver a free-delivery order', async () => {
    const { id } = await placeOrder(LARGE_ORDER);

    const { status } = await act(id, 'deliver', 'rider2');

    expect(status).toBe(200);
  });

  it('denies a customer, and lets an admin deliver', async () => {
    const { id } = await placeOrder();

    const denied = await act(id, 'deliver', 'customer1');

    expect(denied).toEqual({
      status: 403,
      body: { success: false, message: 'You are not permitted to deliver orders.' },
    });
    expect((await act(id, 'deliver', 'admin1')).status).toBe(200);
  });

  it('answers 502 when the PDP cannot be reached', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { id } = await placeOrder();
    server.permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:7766'));

    const response = await act(id, 'deliver', 'rider1');

    expect(response).toEqual({
      status: 502,
      body: { success: false, message: 'Permit could not check deliver on Order.' },
    });
    log.mockRestore();
  });
});
