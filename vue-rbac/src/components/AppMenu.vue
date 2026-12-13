<script setup lang="ts">
import { useDrawerStore } from '@/stores/drawer';

const drawer = useDrawerStore();

const pages = [
  { to: '/customer', icon: 'pi-shopping-cart', label: 'Customer' },
  { to: '/rider', icon: 'pi-truck', label: 'Rider' },
  { to: '/vendor', icon: 'pi-warehouse', label: 'Vendor' },
  { to: '/admin', icon: 'pi-wrench', label: 'Admin' },
];
</script>

<template>
  <nav>
    <ul class="mt-2">
      <li v-for="page of pages" :key="page.to">
        <RouterLink
          :to="page.to"
          class="text-lg px-4 py-2 rounded-md block p-ripple"
          v-ripple
          @click="drawer.close"
        >
          <i :class="['pi', page.icon, 'mr-3']"></i>
          <span>{{ page.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
nav .router-link-active {
  font-weight: bold;
}
</style>
