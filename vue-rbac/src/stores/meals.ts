import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Meal, NewMeal } from '#shared/types';
import { useApiStore } from '@/stores/api';

export const useMealsStore = defineStore('meals', () => {
  const all = ref<Meal[]>([]);
  const api = useApiStore();

  const refresh = async (userId: string) => {
    const meals = await api.call<Meal[]>(userId, 'GET', '/meals');
    if (meals) all.value = meals;
  };

  const add = async (userId: string, meal: NewMeal): Promise<boolean> => {
    const created = await api.call<Meal>(userId, 'POST', '/meals', meal);
    if (created) await refresh(userId);
    return created !== undefined;
  };

  const remove = async (userId: string, mealId: string): Promise<boolean> => {
    const removed = await api.call<{ id: string }>(userId, 'DELETE', `/meal/${mealId}`);
    if (removed) await refresh(userId);
    return removed !== undefined;
  };

  return { add, all, refresh, remove };
});
