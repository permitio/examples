import { defineStore } from 'pinia';
import { useToast } from 'primevue/usetoast';
import { apiRequest } from '@/lib/request';

/** Calls the API as `userId` and shows a failure (a deny included) as a toast. */
export const useApiStore = defineStore('api', () => {
  const toast = useToast();

  /** The answer's data, or `undefined` after showing the error. */
  const call = async <T>(
    userId: string,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T | undefined> => {
    const result = await apiRequest<T>(userId, method, path, body);
    if (result.ok) return result.data;
    toast.add({ severity: 'error', summary: 'Error', detail: result.message, life: 12000 });
    return undefined;
  };

  return { call };
});
