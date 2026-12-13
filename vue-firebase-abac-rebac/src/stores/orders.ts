import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Order, OrderLine } from '#shared/types';
import { useApiStore } from '@/stores/api';

export const useOrdersStore = defineStore('orders', () => {
  const all = ref<Order[]>([]);
  const api = useApiStore();

  const refresh = async () => {
    const orders = await api.call<Order[]>('GET', '/orders');
    if (orders) all.value = orders;
  };

  /** Runs one order action and reloads the orders; the placed or changed order, if it succeeded. */
  const act = async (path: string, body?: unknown): Promise<Order | undefined> => {
    const order = await api.call<Order>('POST', path, body);
    if (order) await refresh();
    return order;
  };

  const add = (meals: OrderLine[]) => act('/orders', { meals });
  const fulfill = (orderId: number) => act(`/order/${orderId}/fulfill`);
  const assignRider = (orderId: number, rider: string) =>
    act(`/order/${orderId}/assign-rider`, { rider });
  const deliver = (orderId: number) => act(`/order/${orderId}/deliver`);

  return { add, all, assignRider, deliver, fulfill, refresh };
});
