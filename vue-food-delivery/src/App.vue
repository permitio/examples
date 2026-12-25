<script setup lang="ts">
import Button from 'primevue/button';
import Drawer from 'primevue/drawer';
import Toast from 'primevue/toast';
import { onBeforeUnmount, onMounted, watch } from 'vue';
import AppMenu from '@/components/AppMenu.vue';
import { useAbilitiesStore } from '@/stores/abilities';
import { useDrawerStore } from '@/stores/drawer';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';
import { useUserStore } from '@/stores/user';

const abilities = useAbilitiesStore();
const drawer = useDrawerStore();
const meals = useMealsStore();
const orders = useOrdersStore();
const user = useUserStore();

/** Asks what the current user may do, then loads only the lists they may read. */
const reload = async () => {
  if (!(await abilities.refresh())) return;
  const { permit } = abilities;
  await Promise.all([
    permit.check('read', 'Meal', {}) ? meals.refresh() : meals.clear(),
    permit.check('read', 'Order', {}) ? orders.refresh() : orders.clear(),
  ]);
};

// A role can change in Permit while the tab is in the background.
const onVisible = () => {
  if (document.visibilityState === 'visible') void reload();
};

onMounted(() => {
  void reload();
  document.addEventListener('visibilitychange', onVisible);
});
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible));
watch(() => user.current, reload);
</script>

<template>
  <header class="p-4 sm:px-8 shadow-md flex justify-between md:hidden">
    <h1 class="text-2xl">Food Delivery</h1>
    <Button
      severity="contrast"
      variant="text"
      icon="pi pi-align-justify"
      aria-label="Open the menu"
      @click="drawer.open"
    />
  </header>

  <Drawer
    v-model:visible="drawer.isVisible"
    header=" "
    position="right"
    :block-scroll="true"
    class="md:hidden"
  >
    <AppMenu />
  </Drawer>

  <div
    class="max-md:hidden shadow dark:shadow-white/40 w-64 p-4 fixed top-0 bottom-0 overflow-y-auto"
  >
    <h1 class="text-3xl mb-4">Food Delivery</h1>
    <AppMenu />
  </div>

  <main class="p-4 sm:px-8 md:ml-64 md:max-w-lg">
    <RouterView />
    <Toast />
  </main>
</template>
