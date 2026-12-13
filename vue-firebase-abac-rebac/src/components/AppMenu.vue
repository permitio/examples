<script setup lang="ts">
import Button from 'primevue/button';
import Tag from 'primevue/tag';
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
  await auth.signOut();
  drawer.close();
  await router.push('/sign-in');
};
</script>

<template>
  <nav class="mb-6">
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

  <section class="ml-2" aria-label="Signed-in user">
    <p class="font-bold">{{ auth.profile?.name ?? auth.currentUser?.email }}</p>
    <p class="text-sm opacity-60 break-all">{{ auth.currentUser?.email }}</p>
    <p v-if="auth.profile" class="mt-2 flex flex-wrap gap-1">
      <Tag v-for="role of auth.profile.roles" :key="role" :value="role" severity="secondary" />
    </p>
    <p v-if="auth.profile?.roles.includes('rider')" class="mt-2 text-sm">
      {{ auth.profile.numberOfRides }} rides
    </p>
    <p v-if="auth.sessionError" class="mt-2 text-sm text-red-500">{{ auth.sessionError }}</p>
    <Button
      class="mt-4 -ml-3"
      variant="text"
      severity="contrast"
      icon="pi pi-sign-out"
      label="Sign out"
      @click="signOut"
    />
  </section>
</template>

<style scoped>
nav .router-link-active {
  font-weight: bold;
}
</style>
