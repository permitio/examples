import { defineStore } from 'pinia';
import { useToast } from 'primevue/usetoast';
import { apiRequest } from '@/lib/request';
import { useUserStore } from '@/stores/user';

/** Calls the API as the current user and shows a failure (a deny included) as a toast. */
export const useApiStore = defineStore('api', () => {
  const toast = useToast();
  const user = useUserStore();

  /** The answer's data, or `undefined` after showing the error. */
  const call = async <T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T | undefined> => {
    const result = await apiRequest<T>(user.current, method, path, body);
    if (result.ok) return result.data;
    toast.add({ severity: 'error', summary: 'Error', detail: result.message, life: 12000 });
    return undefined;
  };

  return { call };
});
