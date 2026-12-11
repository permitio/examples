import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Meal, NewMeal } from '#shared/types';
import { useApiStore } from '@/stores/api';

export const useMealsStore = defineStore('meals', () => {
  const all = ref<Meal[]>([]);
  const api = useApiStore();

  const refresh = async () => {
    const meals = await api.call<Meal[]>('GET', '/meals');
    if (meals) all.value = meals;
  };

  const clear = () => (all.value = []);

  const add = async (meal: NewMeal): Promise<boolean> => {
    const created = await api.call<Meal>('POST', '/meals', meal);
    if (created) await refresh();
    return created !== undefined;
  };

  const remove = async (mealId: string): Promise<boolean> => {
    const removed = await api.call<{ id: string }>('DELETE', `/meal/${mealId}`);
    if (removed) await refresh();
    return removed !== undefined;
  };

  return { add, all, clear, refresh, remove };
});
