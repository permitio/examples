import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '#shared/types';
import { MAX_ORDERS_PER_CITY, readDatabase } from '#server/utils/database';
import { anOrder, pdpDown, storeOrders, useTestData } from '#test/fakes';
import { testServer } from '#test/server';

const permit = await vi.hoisted(async () => (await import('#test/fake-permit')).fakePermit());
vi.mock('#server/utils/permit', () => ({ permit }));

const server = testServer();
const customer = { user: 'customer1', city: 'california' };
const admin = { user: 'admin1', city: 'california' };
const rider = { user: 'rider1', city: 'california' };
const stored = (id: number) => readDatabase().orders.find((order) => order.id === id);

beforeEach(() => {
  vi.resetAllMocks();
  useTestData();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /orders', () => {
  it('prices the order from the menu and adds the flat delivery fee', async () => {
    const reply = await server.post<{ id: number }>(
      '/orders',
      {
        meals: [
          { id: 'margherita-pizza', quantity: 2, price: 1 },
          { id: 'pepperoni-pizza', quantity: 1 },
        ],
      },
      customer,
    );

    expect(reply).toEqual({ status: 201, body: { id: 1 } });
    expect(stored(1)).toMatchObject({
      city: 'california',
      customer: 'customer1',
      vendor: 'vendor1',
      totalPrice: 380,
      deliveryFee: 50,
      grandTotal: 430,
    });
  });

  it('numbers orders in sequence', async () => {
    const body = { meals: [{ id: 'margherita-pizza', quantity: 1 }] };
    await server.post('/orders', body, customer);

    const reply = await server.post('/orders', body, customer);

    expect(reply.body).toEqual({ id: 2 });
  });

  it.each([
    [{ meals: [] }, 'meals must list at least one meal.'],
    [{ meals: [{ id: 'margherita-pizza', quantity: 0 }] }, 'Each meal needs a whole quantity'],
    [{ meals: [{ id: 'clam-chowder', quantity: 1 }] }, 'not on the menu in california'],
    [
      {
        meals: [
          { id: 'margherita-pizza', quantity: 1 },
          { id: 'clam-chowder', quantity: 1 },
        ],
      },
      'not on the menu in california',
    ],
  ])('answers 400 for %j', async (body, message) => {
    const reply = await server.post<{ message: string }>('/orders', body, customer);

    expect(reply.status).toBe(400);
    expect(reply.body.message).toContain(message);
    expect(readDatabase().orders).toEqual([]);
  });

  it('refuses meals from two vendors in one order', async () => {
    await server.post('/meals', { name: 'Burrito bowl', price: 75 }, admin);
    const burrito = readDatabase().meals[0]?.id ?? '';

    const reply = await server.post(
      '/orders',
      {
        meals: [
          { id: 'margherita-pizza', quantity: 1 },
          { id: burrito, quantity: 1 },
        ],
      },
      customer,
    );

    expect(reply).toMatchObject({
      status: 400,
      body: { message: 'An order holds meals from one vendor only.' },
    });
  });

  it(`keeps the newest ${MAX_ORDERS_PER_CITY} orders of a city`, async () => {
    storeOrders(
      ...Array.from({ length: MAX_ORDERS_PER_CITY }, (_, i) =>
        anOrder({ id: MAX_ORDERS_PER_CITY - i }),
      ),
      anOrder({ id: 100, city: 'washington' }),
    );

    await server.post('/orders', { meals: [{ id: 'margherita-pizza', quantity: 1 }] }, customer);

    const ids = readDatabase().orders.map((order) => order.id);
    expect(ids).toHaveLength(MAX_ORDERS_PER_CITY + 1);
    expect(ids).not.toContain(1);
    expect(ids).toContain(100);
  });
});

describe('GET /orders', () => {
  it("returns only the caller's city's orders", async () => {
    storeOrders(anOrder({ id: 2, city: 'washington' }), anOrder({ id: 1 }));

    const reply = await server.get<Order[]>('/orders', customer);

    expect(reply.body.map((order) => order.id)).toEqual([1]);
  });
});

describe('POST /order/:id/fulfill', () => {
  it('marks the order fulfilled', async () => {
    storeOrders(anOrder({ id: 1 }));

    const reply = await server.post('/order/1/fulfill', undefined, { user: 'vendor1' });

    expect(reply).toMatchObject({ status: 200, body: { message: 'Order 1 fulfilled' } });
    expect(stored(1)?.fulfilledTime).toEqual(expect.any(String));
  });

  it('answers 409 for an order fulfilled already', async () => {
    storeOrders(anOrder({ id: 1, fulfilledTime: '2026-11-10T10:00:00.000Z' }));

    const reply = await server.post('/order/1/fulfill', undefined, { user: 'vendor1' });

    expect(reply).toMatchObject({ status: 409, body: { message: 'Order 1 is already fulfilled' } });
  });

  it("answers 404 for another city's order", async () => {
    storeOrders(anOrder({ id: 1, city: 'washington' }));

    const reply = await server.post('/order/1/fulfill', undefined, { user: 'vendor1' });

    expect(reply).toMatchObject({
      status: 404,
      body: { message: 'Order 1 not found in california' },
    });
    expect(stored(1)?.fulfilledTime).toBeUndefined();
  });
});

describe('POST /order/:id/assign-rider', () => {
  beforeEach(() => storeOrders(anOrder({ id: 1 })));

  it('assigns a rider who may deliver orders in this city', async () => {
    const reply = await server.post('/order/1/assign-rider', { rider: 'rider1' }, admin);

    expect(reply).toMatchObject({ status: 200, body: { message: 'rider1 assigned to order 1' } });
    expect(stored(1)).toMatchObject({ rider: 'rider1', admin: 'admin1' });
    expect(permit.check).toHaveBeenCalledWith('rider1', 'deliver', {
      type: 'Order',
      tenant: 'california',
    });
  });

  it('answers 400 for someone who may not deliver here, such as a rider in another city', async () => {
    permit.decide.mockImplementation((user) => user !== 'rider2');

    const reply = await server.post('/order/1/assign-rider', { rider: 'rider2' }, admin);

    expect(reply).toMatchObject({
      status: 400,
      body: {
        message:
          'rider2 may not deliver orders in california: grant them the rider role there first',
      },
    });
    expect(stored(1)?.rider).toBeUndefined();
  });

  it('answers 409 for an order that has a rider', async () => {
    await server.post('/order/1/assign-rider', { rider: 'rider1' }, admin);

    const reply = await server.post('/order/1/assign-rider', { rider: 'rider1' }, admin);

    expect(reply).toMatchObject({ status: 409, body: { message: 'Order 1 already has a rider' } });
  });

  it('answers 400 for a malformed rider key', async () => {
    const reply = await server.post('/order/1/assign-rider', { rider: '' }, admin);

    expect(reply.status).toBe(400);
  });

  it('answers 502 when the PDP cannot check the rider', async () => {
    permit.check.mockImplementation(async (user, action, resource) => {
      if (user === 'rider1') throw pdpDown();
      return permit.decide(user, action, resource);
    });

    const reply = await server.post('/order/1/assign-rider', { rider: 'rider1' }, admin);

    expect(reply).toMatchObject({
      status: 502,
      body: { message: 'Permit could not check deliver on Order.' },
    });
  });
});

describe('POST /order/:id/deliver', () => {
  const ready = { fulfilledTime: '2026-11-10T10:00:00.000Z', rider: 'rider1' };

  it('marks a fulfilled order with a rider delivered', async () => {
    storeOrders(anOrder({ id: 1, ...ready, riderAssignedTime: '2026-11-10T10:05:00.000Z' }));

    const reply = await server.post('/order/1/deliver', undefined, rider);

    expect(reply).toMatchObject({ status: 200, body: { message: 'Order 1 delivered' } });
    expect(stored(1)?.deliveredTime).toEqual(expect.any(String));
  });

  it.each([
    [{}, 'Order 1 is not fulfilled yet'],
    [{ fulfilledTime: '2026-11-10T10:00:00.000Z' }, 'Order 1 has no rider yet'],
    [
      {
        ...ready,
        riderAssignedTime: '2026-11-10T10:05:00.000Z',
        deliveredTime: '2026-11-10T10:30:00.000Z',
      },
      'Order 1 is already delivered',
    ],
  ])('answers 409 for an order with %j', async (fields, message) => {
    storeOrders(anOrder({ id: 1, ...fields }));

    const reply = await server.post('/order/1/deliver', undefined, rider);

    expect(reply).toMatchObject({ status: 409, body: { message } });
  });
});
