import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Order, OrderLine } from '#shared/types';
import { useAbilitiesStore } from '@/stores/abilities';
import { useApiStore } from '@/stores/api';

export const useOrdersStore = defineStore('orders', () => {
  const all = ref<Order[]>([]);
  const abilities = useAbilitiesStore();
  const api = useApiStore();
  let latest = 0;

  /**
   * Loads the orders, or none when the current user may not read them. An answer that arrives after
   * a newer refresh started is ignored: it may be the previous user's.
   */
  const refresh = async () => {
    const request = ++latest;
    const mayRead = abilities.permit.check('read', 'Order', {});
    const orders = mayRead ? await api.call<Order[]>('GET', '/orders') : [];
    if (orders && request === latest) all.value = orders;
  };

  /** Runs one order action and reloads the orders when it succeeded. */
  const act = async (path: string, body?: unknown): Promise<boolean> => {
    const order = await api.call<Order>('POST', path, body);
    if (order) await refresh();
    return order !== undefined;
  };

  const add = (meals: OrderLine[]) => act('/orders', { meals });
  const fulfill = (orderId: number) => act(`/order/${orderId}/fulfill`);
  const assignRider = (orderId: number, rider: string) =>
    act(`/order/${orderId}/assign-rider`, { rider });
  const deliver = (orderId: number) => act(`/order/${orderId}/deliver`);

  return { add, all, assignRider, deliver, fulfill, refresh };
});
