import { defineStore } from 'pinia';
import { useToast } from 'primevue/usetoast';
import { apiRequest } from '@/lib/request';
import { useAuthStore } from '@/stores/auth';

/** Calls the API as the signed-in user and shows a failure (a deny included) as a toast. */
export const useApiStore = defineStore('api', () => {
  const auth = useAuthStore();
  const toast = useToast();

  /** The answer's data, or `undefined` after showing the error. */
  const call = async <T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T | undefined> => {
    const result = await apiRequest<T>(await auth.idToken(), method, path, body);
    if (result.ok) return result.data;
    toast.add({ severity: 'error', summary: 'Error', detail: result.message, life: 12000 });
    return undefined;
  };

  return { call };
});
