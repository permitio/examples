import { describe, expect, it } from 'vitest';
import { SEED_MEALS } from '#shared/demo';
import { MAX_MEALS } from '#backend/database';
import { useTestServer } from '#test/server';

describe('meals (RBAC)', () => {
  const server = useTestServer();

  it('lists the menu to a customer, and not to a rider', async () => {
    const allowed = await server.request('GET', '/api/meals', { user: 'customer1' });
    expect(allowed).toEqual({ status: 200, body: { success: true, data: SEED_MEALS } });
    expect(server.permit.check).toHaveBeenCalledWith('customer1', 'read', {
      type: 'Meal',
      tenant: 'default',
    });

    const denied = await server.request('GET', '/api/meals', { user: 'rider1' });
    expect(denied).toEqual({
      status: 403,
      body: { success: false, message: 'You are not permitted to read Meal.' },
    });
  });

  it('adds a meal with the signed-in vendor as its vendor', async () => {
    const body = { name: '  Calzone ', price: 160 };
    const created = await server.request('POST', '/api/meals', { user: 'vendor2', body });
    expect(created).toMatchObject({
      status: 201,
      body: { data: { name: 'Calzone', price: 160, vendor: 'vendor2', vendorName: 'Sushi Spot' } },
    });
    expect(server.store.read().meals[0]?.name).toBe('Calzone');
  });

  it('ignores a vendor in the body', async () => {
    const body = { name: 'Calzone', price: 160, vendor: 'vendor1', vendorName: 'Pizza Palace' };
    const created = await server.request('POST', '/api/meals', { user: 'vendor2', body });
    expect(created.body).toMatchObject({ data: { vendor: 'vendor2' } });
  });

  it('refuses a meal from a customer, and saves nothing', async () => {
    const body = { name: 'Calzone', price: 160 };
    const denied = await server.request('POST', '/api/meals', { user: 'customer1', body });
    expect(denied.status).toBe(403);
    expect(server.store.read().meals).toHaveLength(SEED_MEALS.length);
  });

  it.each([
    [{ name: 'ab', price: 10 }, 'The meal name needs 3 to 60 characters.'],
    [{ name: 'Calzone', price: 0 }, 'The price must be a number above 0 and at most 100000.'],
    [{ name: 'Calzone', price: '10' }, 'The price must be a number above 0 and at most 100000.'],
    [[], 'Send the meal as a JSON object.'],
  ])('answers 400 for %j', async (body, message) => {
    const response = await server.request('POST', '/api/meals', { user: 'vendor1', body });
    expect(response).toEqual({ status: 400, body: { success: false, message } });
  });

  it('deletes a meal for a vendor, refuses a customer, and answers 404 for an unknown meal', async () => {
    const denied = await server.request('DELETE', '/api/meal/margherita', { user: 'customer1' });
    expect(denied.status).toBe(403);

    const deleted = await server.request('DELETE', '/api/meal/margherita', { user: 'vendor1' });
    expect(deleted.status).toBe(200);
    expect(server.store.read().meals.map(({ id }) => id)).not.toContain('margherita');

    const missing = await server.request('DELETE', '/api/meal/margherita', { user: 'vendor1' });
    expect(missing).toEqual({
      status: 404,
      body: { success: false, message: 'Meal margherita not found.' },
    });
  });

  it(`keeps the newest ${MAX_MEALS} meals`, async () => {
    for (let index = 0; index < MAX_MEALS; index++) {
      const body = { name: `Meal ${index}`, price: 10 };
      await server.request('POST', '/api/meals', { user: 'vendor1', body });
    }
    const { meals } = server.store.read();
    expect(meals).toHaveLength(MAX_MEALS);
    expect(meals[0]?.name).toBe(`Meal ${MAX_MEALS - 1}`);
  });
});
