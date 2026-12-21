import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS, permissionFor } from '#server/middleware/permissions/check-role';
import { pdpDown, useTestData } from '#test/fakes';
import { ROUTES, testServer } from '#test/server';

const permit = await vi.hoisted(async () => (await import('#test/fake-permit')).fakePermit());
vi.mock('#server/utils/permit', () => ({ permit }));

const server = testServer();

beforeEach(() => {
  vi.resetAllMocks();
  useTestData();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('permissionFor', () => {
  it.each([
    ['GET', '/meals', 'Meal', 'read'],
    ['POST', '/meals', 'Meal', 'create'],
    ['DELETE', '/meal/margherita-pizza', 'Meal', 'delete'],
    ['GET', '/orders', 'Order', 'read'],
    ['POST', '/orders', 'Order', 'create'],
    ['POST', '/order/7/fulfill', 'Order', 'fulfill'],
    ['POST', '/order/7/assign-rider', 'Order', 'assign-rider'],
    ['POST', '/order/7/deliver', 'Order', 'deliver'],
  ])('maps %s %s to %s:%s', (method, path, resource, action) => {
    expect(permissionFor(method, path)).toMatchObject({ resource, action });
  });

  it.each([
    ['POST', '/users'],
    ['GET', '/customer'],
    ['GET', '/_nuxt/entry.js'],
    ['GET', '/mealtime'],
  ])('leaves %s %s alone', (method, path) => {
    expect(permissionFor(method, path)).toBeNull();
  });

  it.each([
    ['PUT', '/meals'],
    ['DELETE', '/meals'],
    ['GET', '/meals/'],
    ['POST', '/order/7/refund'],
    ['GET', '/order/7'],
  ])('refuses %s %s, a meal or order route it has no permission for', (method, path) => {
    expect(() => permissionFor(method, path)).toThrow(`No route for ${method} ${path}`);
  });

  it('has a permission for every meal and order route the app serves', () => {
    const protectedRoutes = ROUTES.filter((route) => route.path !== '/users');
    for (const route of protectedRoutes) {
      const path = route.path.replace(':id', '1');
      expect(permissionFor(route.method.toUpperCase(), path), `${route.method} ${path}`).not.toBe(
        null,
      );
    }
    expect(PERMISSIONS).toHaveLength(protectedRoutes.length);
  });
});

describe('the check-role middleware', () => {
  it("asks Permit about the caller's role in the caller's city, with the route's action", async () => {
    await server.post('/order/1/fulfill', undefined, { user: 'vendor2', city: 'washington' });

    expect(permit.check).toHaveBeenCalledWith('vendor2', 'fulfill', {
      type: 'Order',
      tenant: 'washington',
    });
  });

  it('answers 403 and runs no route when Permit denies', async () => {
    permit.decide.mockReturnValue(false);

    const reply = await server.post('/meals', { name: 'Burrito bowl', price: 75 });

    expect(reply).toMatchObject({
      status: 403,
      body: { message: 'You are not permitted to perform this action' },
    });
    permit.decide.mockReturnValue(true);
    const menu = await server.get<unknown[]>('/meals');
    expect(menu.body).toHaveLength(2);
  });

  it('checks the query-free path', async () => {
    permit.decide.mockReturnValue(false);

    const reply = await server.get('/meals?city=washington');

    expect(reply.status).toBe(403);
    expect(permit.check).toHaveBeenCalledWith('customer1', 'read', {
      type: 'Meal',
      tenant: 'california',
    });
  });

  it('answers 400 for an unknown city, before asking Permit', async () => {
    const reply = await server.get('/orders', { city: 'oregon' });

    expect(reply).toMatchObject({ status: 400, body: { message: 'Unknown city: oregon' } });
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 400 for a malformed user key, before asking Permit', async () => {
    const reply = await server.get('/orders', { user: 'not a key' });

    expect(reply.status).toBe(400);
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('answers 502 and logs the failure when the PDP cannot be reached', async () => {
    permit.check.mockRejectedValue(pdpDown());

    const reply = await server.get('/meals');

    expect(reply).toMatchObject({
      status: 502,
      body: { message: 'Permit could not check read on Meal.' },
    });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  it('answers 404 for a meal or order route it has no permission for', async () => {
    const reply = await server.get('/order/1');

    expect(reply).toMatchObject({ status: 404, body: { message: 'No route for GET /order/1' } });
    expect(permit.check).not.toHaveBeenCalled();
  });
});
