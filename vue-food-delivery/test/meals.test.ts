import { describe, expect, it } from 'vitest';
import { SEED_MEALS, TENANT } from '#shared/demo';
import type { Meal } from '#shared/types';
import { useTestServer } from '#test/server';

const server = useTestServer();

describe('GET /api/meals', () => {
  it('lists the demo menu for a user who may read meals', async () => {
    const { status, body } = await server.request('GET', '/api/meals', { user: 'customer1' });

    expect(status).toBe(200);
    expect(body).toEqual({ success: true, data: SEED_MEALS });
    expect(server.permit.check).toHaveBeenCalledWith('customer1', 'read', {
      type: 'Meal',
      tenant: TENANT,
    });
  });

  it('denies a rider, whose role has no read on Meal', async () => {
    const { status, body } = await server.request('GET', '/api/meals', { user: 'rider1' });

    expect(status).toBe(403);
    expect(body).toEqual({
      success: false,
      message: 'You are not permitted to perform this action.',
    });
  });

  it('answers 400 without a user header, before asking Permit', async () => {
    const { status } = await server.request('GET', '/api/meals');

    expect(status).toBe(400);
    expect(server.permit.check).not.toHaveBeenCalled();
  });

  it('answers 400 for a user key with characters Permit does not take', async () => {
    const { status } = await server.request('GET', '/api/meals', { user: 'a b' });

    expect(status).toBe(400);
  });

  it('answers 502 when the PDP cannot be reached', async () => {
    server.permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:7766'));

    const { status, body } = await server.request('GET', '/api/meals', { user: 'customer1' });

    expect(status).toBe(502);
    expect(body).toEqual({ success: false, message: 'Permit could not check read on Meal.' });
  });
});

describe('POST /api/meals', () => {
  it('creates the meal with the caller as its vendor', async () => {
    const { status, body } = await server.request('POST', '/api/meals', {
      user: 'vendor1',
      body: { name: '  Calzone ', price: 150 },
    });

    expect(status).toBe(201);
    const meal = (body as { data: Meal }).data;
    expect(meal).toEqual({
      id: expect.any(String),
      name: 'Calzone',
      price: 150,
      vendor: 'vendor1',
    });
    expect(server.store.read().meals[0]).toEqual(meal);
  });

  it('denies a customer and stores nothing', async () => {
    const { status } = await server.request('POST', '/api/meals', {
      user: 'customer1',
      body: { name: 'Calzone', price: 150 },
    });

    expect(status).toBe(403);
    expect(server.store.read().meals).toEqual(SEED_MEALS);
  });

  it.each([
    [{ name: 'ab', price: 10 }, 'The meal name needs 3 to 60 characters.'],
    [{ name: 'Calzone', price: 0 }, 'The price must be a number above 0 and at most 100000.'],
    [{ name: 'Calzone', price: '10' }, 'The price must be a number above 0 and at most 100000.'],
    [['Calzone', 10], 'Send the meal as a JSON object.'],
  ])('rejects %j with a 400', async (body, message) => {
    const response = await server.request('POST', '/api/meals', { user: 'vendor1', body });

    expect(response).toEqual({ status: 400, body: { success: false, message } });
  });
});

describe('DELETE /api/meal/:id', () => {
  it('removes the meal for an admin', async () => {
    const { status } = await server.request('DELETE', '/api/meal/garlic-bread', { user: 'admin1' });

    expect(status).toBe(200);
    expect(server.store.read().meals.map((meal) => meal.id)).not.toContain('garlic-bread');
  });

  it('denies a customer', async () => {
    const { status } = await server.request('DELETE', '/api/meal/garlic-bread', {
      user: 'customer1',
    });

    expect(status).toBe(403);
    expect(server.store.read().meals).toHaveLength(SEED_MEALS.length);
  });

  it('answers 404 for a meal that does not exist', async () => {
    const { status } = await server.request('DELETE', '/api/meal/nope', { user: 'vendor1' });

    expect(status).toBe(404);
  });
});
