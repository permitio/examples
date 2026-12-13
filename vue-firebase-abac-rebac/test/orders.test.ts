import { describe, expect, it } from 'vitest';
import type { Order } from '#shared/types';
import { useTestServer } from '#test/server';

describe('orders', () => {
  const server = useTestServer();

  const placeOrder = async (meals: Array<{ id: string; quantity: number }>, user = 'customer1') => {
    const response = await server.request('POST', '/api/orders', { user, body: { meals } });
    return { ...response, order: (response.body as { data?: Order }).data };
  };

  describe('POST /api/orders', () => {
    it('prices the order from the menu, waives delivery from 500, and saves it', async () => {
      const { status, order } = await placeOrder([
        { id: 'margherita', quantity: 2 },
        { id: 'party-pizza', quantity: 1 },
      ]);
      expect(status).toBe(201);
      expect(order).toMatchObject({
        totalPrice: 620,
        deliveryFee: 0,
        grandTotal: 620,
        vendor: 'vendor1',
        vendorName: 'Pizza Palace',
        customer: 'customer1',
        customerName: 'Cora Customer',
      });
      expect(order?.id).toMatch(/^[a-f0-9]{8}$/);
      expect(server.store.read().orders[0]?.id).toBe(order?.id);
    });

    it('charges the delivery fee under 500 and asks Permit with the cost (ABAC)', async () => {
      const paid = await placeOrder([{ id: 'sushi-platter', quantity: 1 }]);
      expect(paid.order).toMatchObject({ totalPrice: 450, deliveryFee: 50, grandTotal: 500 });

      const free = await placeOrder([
        { id: 'salmon-roll', quantity: 1 },
        { id: 'sushi-platter', quantity: 1 },
      ]);
      expect(free.order).toMatchObject({ totalPrice: 540, deliveryFee: 0, grandTotal: 540 });
      expect(server.permit.check).toHaveBeenCalledWith('customer1', 'create-with-free-delivery', {
        type: 'Order',
        tenant: 'default',
        attributes: { cost: 540 },
      });
    });

    it('sends the exact cost, so 500 is free and 499 is not', async () => {
      server.store.update((data) => {
        data.meals.push(
          { id: 'five-hundred', name: 'Feast', price: 500, vendor: 'vendor2', vendorName: 'S' },
          { id: 'four-ninety-nine', name: 'Near', price: 499, vendor: 'vendor2', vendorName: 'S' },
        );
      });
      const at500 = await placeOrder([{ id: 'five-hundred', quantity: 1 }]);
      const at499 = await placeOrder([{ id: 'four-ninety-nine', quantity: 1 }]);
      expect(at500.order?.deliveryFee).toBe(0);
      expect(at499.order?.deliveryFee).toBe(50);
    });

    it('creates the order instance in Permit and makes the vendor its Order#vendor', async () => {
      const { order } = await placeOrder([{ id: 'salmon-roll', quantity: 1 }]);
      expect(server.permit.api.resourceInstances.create).toHaveBeenCalledWith({
        key: order?.id,
        resource: 'Order',
        tenant: 'default',
      });
      expect(server.permit.api.roleAssignments.assign).toHaveBeenCalledWith({
        user: 'vendor2',
        role: 'vendor',
        resource_instance: `Order:${order?.id}`,
        tenant: 'default',
      });
    });

    it('ignores prices, vendor and customer in the body', async () => {
      const body = {
        meals: [{ id: 'margherita', quantity: 1, price: 1 }],
        vendor: 'vendor2',
        customer: 'admin1',
        deliveryFee: 0,
      };
      const response = await server.request('POST', '/api/orders', { user: 'customer1', body });
      expect(response.body).toMatchObject({
        data: { totalPrice: 120, deliveryFee: 50, vendor: 'vendor1', customer: 'customer1' },
      });
    });

    it('refuses an order from a vendor, and saves nothing', async () => {
      const response = await placeOrder([{ id: 'margherita', quantity: 1 }], 'vendor1');
      expect(response).toMatchObject({
        status: 403,
        body: { success: false, message: 'You are not permitted to create Order.' },
      });
      expect(server.store.read().orders).toEqual([]);
    });

    it.each([
      [[], 'An order needs 1 to 20 meals.'],
      [[{ id: 'margherita', quantity: 0 }], 'The quantity must be 1 to 99.'],
      [[{ id: 'margherita', quantity: 1.5 }], 'Each order line needs a whole-number quantity.'],
      [[{ quantity: 1 }], 'Each order line needs a meal id.'],
      [[{ id: 'tofu', quantity: 1 }], 'Meal tofu is not on the menu.'],
      [
        [
          { id: 'margherita', quantity: 1 },
          { id: 'salmon-roll', quantity: 1 },
        ],
        'Order from one vendor at a time.',
      ],
    ])('answers 400 for %j', async (meals, message) => {
      const response = await placeOrder(meals as Array<{ id: string; quantity: number }>);
      expect(response).toMatchObject({ status: 400, body: { success: false, message } });
    });

    it('saves nothing when Permit cannot create the order instance', async () => {
      server.permit.api.resourceInstances.create.mockRejectedValueOnce(new Error('timeout'));
      const response = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      expect(response.status).toBe(502);
      expect(response.body).toMatchObject({ message: expect.stringMatching(/^Permit could not/) });
      expect(server.store.read().orders).toEqual([]);
    });

    it('answers 502, not a deny, when the PDP fails', async () => {
      server.permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
      const response = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      expect(response).toMatchObject({
        status: 502,
        body: { message: 'Permit could not check create on Order.' },
      });
    });
  });

  describe('POST /api/order/:id/fulfill (ReBAC)', () => {
    it('lets the vendor of the order fulfill it, once', async () => {
      const { order } = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      const path = `/api/order/${order?.id}/fulfill`;

      const fulfilled = await server.request('POST', path, { user: 'vendor1' });
      expect(fulfilled.status).toBe(200);
      expect(server.permit.check).toHaveBeenLastCalledWith('vendor1', 'fulfill', {
        type: 'Order',
        key: order?.id,
        tenant: 'default',
      });
      expect(server.store.read().orders[0]?.fulfilledTime).toEqual(expect.any(String));

      const again = await server.request('POST', path, { user: 'vendor1' });
      expect(again.status).toBe(409);
    });

    it("refuses another vendor's order and a customer", async () => {
      const { order } = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      const path = `/api/order/${order?.id}/fulfill`;
      for (const user of ['vendor2', 'customer1']) {
        const denied = await server.request('POST', path, { user });
        expect(denied).toEqual({
          status: 403,
          body: {
            success: false,
            message: `Only the vendor of order ${order?.id} (or an admin) may fulfill it.`,
          },
        });
      }
      expect(server.store.read().orders[0]?.fulfilledTime).toBeUndefined();
    });

    it('lets an admin fulfill any order', async () => {
      const { order } = await placeOrder([{ id: 'salmon-roll', quantity: 1 }]);
      const response = await server.request('POST', `/api/order/${order?.id}/fulfill`, {
        user: 'admin1',
      });
      expect(response.status).toBe(200);
    });

    it('answers 404 for an unknown order and 400 for a malformed id', async () => {
      const missing = await server.request('POST', '/api/order/abcd1234/fulfill', {
        user: 'vendor1',
      });
      expect(missing).toEqual({
        status: 404,
        body: { success: false, message: 'Order abcd1234 not found.' },
      });
      const malformed = await server.request('POST', '/api/order/..%2Fx/fulfill', {
        user: 'vendor1',
      });
      expect(malformed.status).toBe(400);
    });
  });

  describe('POST /api/order/:id/assign-rider', () => {
    it('lets an admin assign a rider, once, and refuses everyone else', async () => {
      const { order } = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      const path = `/api/order/${order?.id}/assign-rider`;
      const body = { rider: 'Rita Rider' };

      for (const user of ['customer1', 'vendor1', 'rider1']) {
        expect((await server.request('POST', path, { user, body })).status).toBe(403);
      }
      const assigned = await server.request('POST', path, { user: 'admin1', body });
      expect(assigned.body).toMatchObject({ data: { rider: 'Rita Rider', admin: 'Ada Admin' } });
      expect((await server.request('POST', path, { user: 'admin1', body })).status).toBe(409);
    });

    it('answers 400 without a rider', async () => {
      const { order } = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      const response = await server.request('POST', `/api/order/${order?.id}/assign-rider`, {
        user: 'admin1',
        body: { rider: ' ' },
      });
      expect(response).toEqual({
        status: 400,
        body: { success: false, message: 'The rider needs 3 to 60 characters.' },
      });
    });
  });

  describe('POST /api/order/:id/deliver (ABAC)', () => {
    it('lets a new rider deliver an order under 500, and adds one ride', async () => {
      const { order } = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      const response = await server.request('POST', `/api/order/${order?.id}/deliver`, {
        user: 'rider2',
      });
      expect(response.body).toMatchObject({ data: { deliveredBy: 'Ravi Rider' } });
      expect(server.permit.check).toHaveBeenLastCalledWith(
        { key: 'rider2', attributes: { number_of_rides: 40 } },
        'deliver',
        { type: 'Order', tenant: 'default', attributes: { cost: 120 } },
      );
      expect(server.store.read().rides['rider2']).toBe(41);
    });

    it('keeps an order with free delivery for riders with 500 rides or more', async () => {
      const { order } = await placeOrder([{ id: 'sushi-platter', quantity: 2 }]);
      const path = `/api/order/${order?.id}/deliver`;

      const denied = await server.request('POST', path, { user: 'rider2' });
      expect(denied).toEqual({
        status: 403,
        body: {
          success: false,
          message: `You may not deliver order ${order?.id} (900 💵) with 40 rides.`,
        },
      });
      expect(server.store.read().rides['rider2']).toBe(40);

      const delivered = await server.request('POST', path, { user: 'rider1' });
      expect(delivered.status).toBe(200);
      expect(server.store.read().rides['rider1']).toBe(621);
      expect((await server.request('POST', path, { user: 'rider1' })).status).toBe(409);
    });

    it('refuses a customer and a vendor', async () => {
      const { order } = await placeOrder([{ id: 'margherita', quantity: 1 }]);
      const path = `/api/order/${order?.id}/deliver`;
      for (const user of ['customer1', 'vendor1']) {
        expect((await server.request('POST', path, { user })).status).toBe(403);
      }
    });
  });

  it('lists the orders to every role that may read them', async () => {
    await placeOrder([{ id: 'margherita', quantity: 1 }]);
    for (const user of ['customer1', 'vendor1', 'rider1', 'admin1']) {
      const response = await server.request('GET', '/api/orders', { user });
      expect(response.body).toMatchObject({ success: true, data: [{ vendor: 'vendor1' }] });
    }
  });
});
