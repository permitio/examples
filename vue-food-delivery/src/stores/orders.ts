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

  const clear = () => (all.value = []);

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

  return { add, all, assignRider, clear, deliver, fulfill, refresh };
});
