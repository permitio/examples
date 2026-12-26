import { describe, expect, it } from 'vitest';
import { TENANT } from '#shared/demo';
import { bulkQueries } from '#server/abilities';
import { useTestServer } from '#test/server';

const server = useTestServer();

/** The body the UI Permissions SDK's loadLocalStateBulk() sends. */
const bulkBody = (resources: Array<[string, string]>) => ({
  resourcesAndActions: resources.map(([action, resource]) => ({
    action,
    resource,
    resourceAttributes: {},
  })),
});

describe('POST /api/abilities', () => {
  it('answers each check in order, as the permittedList the UI Permissions SDK reads', async () => {
    const { status, body } = await server.request('POST', '/api/abilities?user=rider1', {
      body: bulkBody([
        ['deliver', 'Order'],
        ['fulfill', 'Order'],
        ['read', 'Order'],
        ['read', 'Meal'],
      ]),
    });

    expect(status).toBe(200);
    expect(body).toEqual({ permittedList: [true, false, true, false] });
    expect(server.permit.bulkCheck).toHaveBeenCalledTimes(1);
  });

  it('answers 400 without a user', async () => {
    const { status } = await server.request('POST', '/api/abilities', {
      body: bulkBody([['read', 'Meal']]),
    });

    expect(status).toBe(400);
    expect(server.permit.bulkCheck).not.toHaveBeenCalled();
  });

  it('answers 400 for a malformed JSON body', async () => {
    const response = await server.request('POST', '/api/abilities?user=rider1', {
      rawBody: '{"resourcesAndActions": [',
    });

    expect(response).toEqual({
      status: 400,
      body: { success: false, message: 'The request body is not valid JSON.' },
    });
  });

  it('answers 502 when Permit fails', async () => {
    server.permit.bulkCheck.mockRejectedValueOnce(new Error('PDP timeout'));

    const { status, body } = await server.request('POST', '/api/abilities?user=rider1', {
      body: bulkBody([['read', 'Meal']]),
    });

    expect(status).toBe(502);
    expect(body).toEqual({
      success: false,
      message: 'Permit could not check what this user may do.',
    });
  });
});

describe('bulkQueries', () => {
  it('asks in the default tenant, with resource attributes when sent', () => {
    const queries = bulkQueries('vendor1', {
      resourcesAndActions: [{ action: 'read', resource: 'Order', resourceAttributes: { cost: 5 } }],
    });

    expect(queries).toEqual([
      {
        user: 'vendor1',
        action: 'read',
        resource: { type: 'Order', attributes: { cost: 5 }, tenant: TENANT },
      },
    ]);
  });

  it('splits a `type:key` resource into its type and instance key', () => {
    const [query] = bulkQueries('vendor1', {
      resourcesAndActions: [{ action: 'fulfill', resource: 'Order:7' }],
    });

    expect(query?.resource).toEqual({ type: 'Order', key: '7', tenant: TENANT });
  });

  it.each([
    [{}, 'Send 1 to 50 checks in resourcesAndActions.'],
    [{ resourcesAndActions: [] }, 'Send 1 to 50 checks in resourcesAndActions.'],
    [
      { resourcesAndActions: Array.from({ length: 51 }, () => ({ action: 'a', resource: 'b' })) },
      'Send 1 to 50 checks in resourcesAndActions.',
    ],
    [{ resourcesAndActions: [{ resource: 'Meal' }] }, 'Each check needs an action and a resource.'],
    [
      { resourcesAndActions: [{ action: 'read', resource: '' }] },
      'Each check needs an action and a resource.',
    ],
  ])('rejects %j', (body, message) => {
    expect(() => bulkQueries('vendor1', body)).toThrow(message);
  });
});
