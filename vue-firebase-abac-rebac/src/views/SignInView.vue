<script setup lang="ts">
import Button from 'primevue/button';
import { useToast } from 'primevue/usetoast';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { authEmulatorUrl } from '@/stores/firebase';

const auth = useAuthStore();
const isSigningIn = ref(false);
const router = useRouter();
const toast = useToast();

const signIn = async () => {
  isSigningIn.value = true;
  try {
    await auth.signInWithGoogle();
    await router.push({ name: 'customer' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    toast.add({ severity: 'error', summary: 'Sign-in failed', detail, life: 12000 });
  } finally {
    isSigningIn.value = false;
  }
};
</script>

<template>
  <section class="max-w-md mx-auto mt-24 text-center">
    <h2 class="text-2xl mb-4">Sign in to order, cook and deliver</h2>
    <p class="mb-8 opacity-75">
      Firebase signs you in. Permit then decides what you may do, from your role, the order's cost,
      your rides and the orders you sell.
    </p>
    <Button
      label="Sign in with Google"
      icon="pi pi-google"
      :loading="isSigningIn"
      @click="signIn"
    />
    <p v-if="authEmulatorUrl" class="mt-8 text-sm opacity-60">
      This app uses the Firebase Auth emulator: pick a demo user (customer1, vendor1, vendor2,
      rider1, rider2 or admin1) in the window that opens.
    </p>
  </section>
</template>
