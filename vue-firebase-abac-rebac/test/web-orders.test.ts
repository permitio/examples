import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';

const call = vi.fn();
vi.mock('@/stores/api', () => ({ useApiStore: () => ({ call }) }));

beforeEach(() => {
  setActivePinia(createPinia());
  call.mockReset();
});

describe('the orders store', () => {
  it('places an order and reloads the orders', async () => {
    const order = { id: 'abcd1234', deliveryFee: 0 };
    call.mockResolvedValueOnce(order).mockResolvedValueOnce([order]);
    const orders = useOrdersStore();

    expect(await orders.add([{ id: 'margherita', quantity: 2 }])).toEqual(order);

    expect(call).toHaveBeenNthCalledWith(1, 'POST', '/orders', {
      meals: [{ id: 'margherita', quantity: 2 }],
    });
    expect(call).toHaveBeenNthCalledWith(2, 'GET', '/orders');
    expect(orders.all).toEqual([order]);
  });

  it('calls the route of each action', async () => {
    call.mockResolvedValue(undefined);
    const orders = useOrdersStore();

    await orders.fulfill('abcd1234');
    await orders.assignRider('abcd1234', 'Rita Rider');
    await orders.deliver('abcd1234');

    expect(call.mock.calls).toEqual([
      ['POST', '/order/abcd1234/fulfill', undefined],
      ['POST', '/order/abcd1234/assign-rider', { rider: 'Rita Rider' }],
      ['POST', '/order/abcd1234/deliver', undefined],
    ]);
  });

  it('keeps the orders it has when an action is denied', async () => {
    const orders = useOrdersStore();
    orders.all = [{ id: 'abcd1234' } as never];
    call.mockResolvedValueOnce(undefined);

    expect(await orders.deliver('abcd1234')).toBeUndefined();

    expect(call).toHaveBeenCalledTimes(1);
    expect(orders.all).toEqual([{ id: 'abcd1234' }]);
  });
});

describe('the meals store', () => {
  it('adds and removes meals, reloading the menu after each', async () => {
    const meals = useMealsStore();
    call.mockResolvedValueOnce({ id: 'm1' }).mockResolvedValueOnce([{ id: 'm1' }]);
    expect(await meals.add({ name: 'Calzone', price: 160 })).toBe(true);
    expect(meals.all).toEqual([{ id: 'm1' }]);

    call.mockResolvedValueOnce(undefined);
    expect(await meals.remove('m1')).toBe(false);
    expect(call).toHaveBeenCalledTimes(3);
  });
});
