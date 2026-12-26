import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Meal, NewMeal } from '#shared/types';
import { useAbilitiesStore } from '@/stores/abilities';
import { useApiStore } from '@/stores/api';

export const useMealsStore = defineStore('meals', () => {
  const all = ref<Meal[]>([]);
  const abilities = useAbilitiesStore();
  const api = useApiStore();
  let latest = 0;

  /**
   * Loads the meals, or none when the current user may not read them. An answer that arrives after
   * a newer refresh started is ignored: it may be the previous user's.
   */
  const refresh = async () => {
    const request = ++latest;
    const mayRead = abilities.permit.check('read', 'Meal', {});
    const meals = mayRead ? await api.call<Meal[]>('GET', '/meals') : [];
    if (meals && request === latest) all.value = meals;
  };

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

  return { add, all, refresh, remove };
});
