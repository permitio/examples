import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Order, OrderLine } from '#shared/types';
import { useApiStore } from '@/stores/api';

export const useOrdersStore = defineStore('orders', () => {
  const all = ref<Order[]>([]);
  const api = useApiStore();

  const refresh = async (userId: string) => {
    const orders = await api.call<Order[]>(userId, 'GET', '/orders');
    if (orders) all.value = orders;
  };

  /** Runs one order action as `userId` and reloads the orders when it succeeded. */
  const act = async (userId: string, path: string, body?: unknown): Promise<boolean> => {
    const order = await api.call<Order>(userId, 'POST', path, body);
    if (order) await refresh(userId);
    return order !== undefined;
  };

  const add = (userId: string, meals: OrderLine[]) => act(userId, '/orders', { meals });
  const fulfill = (userId: string, orderId: number) => act(userId, `/order/${orderId}/fulfill`);
  const assignRider = (userId: string, orderId: number, rider: string) =>
    act(userId, `/order/${orderId}/assign-rider`, { rider });
  const deliver = (userId: string, orderId: number) => act(userId, `/order/${orderId}/deliver`);

  return { add, all, assignRider, deliver, fulfill, refresh };
});
