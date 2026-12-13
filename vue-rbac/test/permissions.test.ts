import { describe, expect, it } from 'vitest';
import { TENANT } from '#shared/demo';
import { permissionFor } from '#backend/permissions';
import { useTestServer } from '#test/server';

describe('permissionFor', () => {
  it.each([
    ['GET', '/meals', 'read', 'Meal'],
    ['POST', '/meals', 'create', 'Meal'],
    ['DELETE', '/meal/garlic-bread', 'delete', 'Meal'],
    ['GET', '/orders', 'read', 'Order'],
    ['POST', '/orders', 'create', 'Order'],
    ['POST', '/order/7/fulfill', 'fulfill', 'Order'],
    ['POST', '/order/7/assign-rider', 'assign-rider', 'Order'],
    ['POST', '/order/7/deliver', 'deliver', 'Order'],
  ])('reads %s %s as %s on %s', (method, path, action, resource) => {
    expect(permissionFor(method, path)).toEqual({ action, resource });
  });

  it.each([
    ['DELETE', '/meals'],
    ['GET', '/meal/garlic-bread'],
    ['PUT', '/orders'],
    ['GET', '/order/7/deliver'],
    ['POST', '/order/7/cancel'],
    ['POST', '/order/7/deliver/now'],
    ['GET', '/abilities'],
  ])('finds no permission for %s %s', (method, path) => {
    expect(permissionFor(method, path)).toBeUndefined();
  });
});

describe('the permissions middleware', () => {
  const server = useTestServer();

  it('asks Permit about the user in the header, and the action and resource of the route', async () => {
    await server.request('POST', '/api/order/3/deliver', { user: 'rider1' });

    expect(server.permit.check).toHaveBeenCalledExactlyOnceWith('rider1', 'deliver', {
      type: 'Order',
      tenant: TENANT,
    });
  });

  it('answers an unknown API route 404 without asking Permit', async () => {
    const { status } = await server.request('POST', '/api/order/3/cancel', { user: 'admin1' });

    expect(status).toBe(404);
    expect(server.permit.check).not.toHaveBeenCalled();
  });
});
