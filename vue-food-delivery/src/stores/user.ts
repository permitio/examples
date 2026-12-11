import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { DEMO_USERS } from '#shared/demo';

const STORAGE_KEY = 'food-delivery-user';
export const users = DEMO_USERS.map((user) => user.key);

/**
 * The user the app acts as. It stands in for sign-in: the sidebar switches between the demo users,
 * and the browser remembers the choice.
 */
export const useUserStore = defineStore('user', () => {
  const current = ref(localStorage.getItem(STORAGE_KEY) ?? 'customer1');
  watch(current, (user) => localStorage.setItem(STORAGE_KEY, user));
  return { current };
});
