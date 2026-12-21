import { describe, expect, it } from 'vitest';
import { TENANT } from '#shared/demo';
import type { Order } from '#shared/types';
import { MAX_ORDERS } from '#backend/store';
import { useTestServer } from '#test/server';

const server = useTestServer();

const placeOrder = async (user = 'customer1') => {
  const { status, body } = await server.request('POST', '/api/orders', {
    user,
    body: {
      meals: [
        { id: 'margherita-pizza', quantity: 2 },
        { id: 'garlic-bread', quantity: 1 },
      ],
    },
  });
  expect(status).toBe(201);
  return (body as { data: Order }).data;
};

describe('POST /api/orders', () => {
  it('prices the order from the menu and records the customer and vendor', async () => {
    const order = await placeOrder();

    expect(order).toMatchObject({
      id: 1,
      totalPrice: 280,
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

  it('numbers orders one after another', async () => {
    await placeOrder();
    const second = await placeOrder();

    expect(second.id).toBe(2);
  });

  it('denies a vendor', async () => {
    const { status } = await server.request('POST', '/api/orders', {
      user: 'vendor1',
      body: { meals: [{ id: 'garlic-bread', quantity: 1 }] },
    });

    expect(status).toBe(403);
    expect(server.store.read().orders).toEqual([]);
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
    await server.request('POST', '/api/meals', {
      user: 'admin1',
      body: { name: 'Admin special', price: 10 },
    });
    const special = server.store.read().meals[0];

    const { status, body } = await server.request('POST', '/api/orders', {
      user: 'customer1',
      body: {
        meals: [
          { id: special?.id, quantity: 1 },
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

  it(`keeps only the newest ${MAX_ORDERS} orders`, async () => {
    server.store.update((data) => {
      data.orders = Array.from({ length: MAX_ORDERS }, (_, index) => ({
        id: MAX_ORDERS - index,
        meals: [],
        totalPrice: 0,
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
});

describe('order actions', () => {
  it('lets the vendor fulfill an order once', async () => {
    const { id } = await placeOrder();

    const first = await server.request('POST', `/api/order/${id}/fulfill`, { user: 'vendor1' });
    const again = await server.request('POST', `/api/order/${id}/fulfill`, { user: 'vendor1' });

    expect(first.status).toBe(200);
    expect((first.body as { data: Order }).data.fulfilledTime).toEqual(expect.any(String));
    expect(again).toEqual({
      status: 409,
      body: { success: false, message: `Order ${id} is already fulfilled` },
    });
  });

  it('denies a rider fulfilling an order', async () => {
    const { id } = await placeOrder();

    const { status } = await server.request('POST', `/api/order/${id}/fulfill`, { user: 'rider1' });

    expect(status).toBe(403);
    expect(server.store.read().orders[0]?.fulfilledTime).toBeUndefined();
  });

  it('lets an admin assign a rider, recording who assigned whom', async () => {
    const { id } = await placeOrder();

    const { status, body } = await server.request('POST', `/api/order/${id}/assign-rider`, {
      user: 'admin1',
      body: { rider: 'rider1' },
    });

    expect(status).toBe(200);
    expect((body as { data: Order }).data).toMatchObject({
      admin: 'admin1',
      rider: 'rider1',
      riderAssignedTime: expect.any(String),
    });
  });

  it('denies a vendor assigning a rider', async () => {
    const { id } = await placeOrder();

    const { status } = await server.request('POST', `/api/order/${id}/assign-rider`, {
      user: 'vendor1',
      body: { rider: 'rider1' },
    });

    expect(status).toBe(403);
  });

  it('refuses a second rider for the same order', async () => {
    const { id } = await placeOrder();
    const assign = () =>
      server.request('POST', `/api/order/${id}/assign-rider`, {
        user: 'admin1',
        body: { rider: 'rider1' },
      });

    await assign();
    const { status } = await assign();

    expect(status).toBe(409);
  });

  it('rejects an assignment without a valid rider key', async () => {
    const { id } = await placeOrder();

    const { status } = await server.request('POST', `/api/order/${id}/assign-rider`, {
      user: 'admin1',
      body: { rider: '' },
    });

    expect(status).toBe(400);
  });

  it('lets a rider deliver an order once, and denies a customer', async () => {
    const { id } = await placeOrder();

    const denied = await server.request('POST', `/api/order/${id}/deliver`, { user: 'customer1' });
    const delivered = await server.request('POST', `/api/order/${id}/deliver`, { user: 'rider1' });
    const again = await server.request('POST', `/api/order/${id}/deliver`, { user: 'rider1' });

    expect(denied.status).toBe(403);
    expect(delivered.status).toBe(200);
    expect(again.status).toBe(409);
  });

  it('answers 404 for an order that does not exist and 400 for an invalid id', async () => {
    const missing = await server.request('POST', '/api/order/42/deliver', { user: 'rider1' });
    const invalid = await server.request('POST', '/api/order/abc/deliver', { user: 'rider1' });

    expect(missing).toEqual({
      status: 404,
      body: { success: false, message: 'Order 42 not found' },
    });
    expect(invalid.status).toBe(400);
  });

  it('checks permission before looking for the order', async () => {
    const { status } = await server.request('POST', '/api/order/42/fulfill', { user: 'customer1' });

    expect(status).toBe(403);
  });
});
