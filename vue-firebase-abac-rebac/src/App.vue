<script setup lang="ts">
import Button from 'primevue/button';
import Drawer from 'primevue/drawer';
import Toast from 'primevue/toast';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppMenu from '@/components/AppMenu.vue';
import { useDrawerStore } from '@/stores/drawer';

const drawer = useDrawerStore();
const route = useRoute();
const isSignInPage = computed(() => route.name === 'sign-in');
</script>

<template>
  <main v-if="isSignInPage" class="p-4">
    <h1 class="text-3xl text-center mt-12">Food Delivery</h1>
    <RouterView />
    <Toast />
  </main>

  <template v-else>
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

    <div class="max-md:hidden shadow dark:shadow-white/40 w-64 p-4 fixed top-0 bottom-0">
      <h1 class="text-3xl mb-4">Food Delivery</h1>
      <AppMenu />
    </div>

    <main class="p-4 sm:px-8 md:ml-64 md:max-w-lg">
      <RouterView />
      <Toast />
    </main>
  </template>
</template>
