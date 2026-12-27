<script setup lang="ts">
import Select from 'primevue/select';
import { UI_CHECKS, useAbilitiesStore } from '@/stores/abilities';
import { useDrawerStore } from '@/stores/drawer';
import { users, useUserStore } from '@/stores/user';

const abilities = useAbilitiesStore();
const drawer = useDrawerStore();
const user = useUserStore();

const pages = [
  { to: '/customer', icon: 'pi-shopping-cart', label: 'Customer' },
  { to: '/rider', icon: 'pi-truck', label: 'Rider' },
  { to: '/vendor', icon: 'pi-warehouse', label: 'Vendor' },
  { to: '/admin', icon: 'pi-wrench', label: 'Admin' },
];

const resourceOf = (resource: string | { type: string }) =>
  typeof resource === 'string' ? resource : resource.type;
</script>

<template>
  <nav class="mb-4">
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
  <label for="current-user" class="block ml-2 mb-1 font-bold">Current User</label>
  <Select v-model="user.current" :options="users" input-id="current-user" class="ml-2 w-36" />

  <!-- The CASL ability built from the UI Permissions SDK's answers (src/stores/abilities.ts). -->
  <h4 class="ml-2 mt-6 mb-1 font-bold">What {{ user.current }} may do</h4>
  <ul class="ml-2 text-sm">
    <li
      v-for="{ action, resource } of UI_CHECKS"
      :key="`${action}:${resourceOf(resource)}`"
      class="flex items-center gap-2"
    >
      <i
        v-if="abilities.current.can(action, resourceOf(resource))"
        class="pi pi-check text-green-600"
        aria-label="allowed"
      ></i>
      <i v-else class="pi pi-times text-red-500" aria-label="denied"></i>
      <span>{{ action }} {{ resourceOf(resource) }}</span>
    </li>
  </ul>
</template>

<style scoped>
nav .router-link-active {
  font-weight: bold;
}
</style>
