<script setup lang="ts">
import Button from 'primevue/button';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useDrawerStore } from '@/stores/drawer';

const auth = useAuthStore();
const drawer = useDrawerStore();
const router = useRouter();

const pages = [
  { to: '/customer', icon: 'pi-shopping-cart', label: 'Customer' },
  { to: '/rider', icon: 'pi-truck', label: 'Rider' },
  { to: '/vendor', icon: 'pi-warehouse', label: 'Vendor' },
  { to: '/admin', icon: 'pi-wrench', label: 'Admin' },
];

const signOut = async () => {
  drawer.close();
  await auth.signOut();
  await router.push({ name: 'sign-in' });
};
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
  <div v-if="auth.currentUser" class="mt-8 px-4">
    <p class="text-sm opacity-60">Signed in as</p>
    <p class="font-bold">{{ auth.currentUser.displayName ?? auth.currentUser.email }}</p>
    <p class="text-sm mb-3">
      <span class="opacity-60">Permit user key: </span>
      <code data-testid="uid">{{ auth.currentUser.uid }}</code>
    </p>
    <Button label="Sign out" severity="secondary" size="small" @click="signOut" />
  </div>
</template>

<style scoped>
nav .router-link-active {
  font-weight: bold;
}
</style>
