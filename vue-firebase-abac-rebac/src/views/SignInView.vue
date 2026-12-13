<script setup lang="ts">
import Button from 'primevue/button';
import Message from 'primevue/message';
import { useToast } from 'primevue/usetoast';
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { DEMO_USERS } from '#shared/demo';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const router = useRouter();
const toast = useToast();
const signingInAs = ref('');

/** Runs one sign-in; Firebase's error (closed popup, wrong password...) shows as a toast. */
const signIn = async (who: string, attempt: () => Promise<void>) => {
  signingInAs.value = who;
  try {
    await attempt();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    toast.add({ severity: 'error', summary: 'Could not sign in', detail, life: 12000 });
  } finally {
    signingInAs.value = '';
  }
};

// The app opens on the page of the user's role, once the backend has synced them to Permit.
watch(
  () => auth.profile,
  (profile) => profile && router.replace(`/${profile.roles[0] ?? 'customer'}`),
  { immediate: true },
);
</script>

<template>
  <h2 class="text-center text-3xl font-bold mb-2 mt-16">Food Delivery</h2>
  <p class="text-center opacity-70 mb-8">Sign in with Firebase to order, cook and deliver.</p>

  <p class="text-center">
    <Button
      severity="secondary"
      variant="outlined"
      class="rounded-full"
      icon="pi pi-google"
      label="Sign in with Google"
      :loading="signingInAs === 'google'"
      @click="signIn('google', auth.signInWithGoogle)"
    />
  </p>

  <Message v-if="auth.sessionError" severity="error" class="mt-6">{{ auth.sessionError }}</Message>

  <section v-if="auth.isEmulator" class="mt-10" aria-labelledby="demo-users">
    <h3 id="demo-users" class="text-lg font-bold mb-1">Demo users</h3>
    <p class="text-sm opacity-70 mb-4">
      Accounts in the Firebase Auth Emulator, with the roles setup gave them in Permit.
    </p>
    <ul class="flex flex-col gap-2">
      <li v-for="user of DEMO_USERS" :key="user.uid">
        <Button
          severity="secondary"
          variant="outlined"
          class="w-full justify-between"
          :loading="signingInAs === user.uid"
          :aria-label="`Sign in as ${user.name}`"
          @click="signIn(user.uid, () => auth.signInAsDemoUser(user.email))"
        >
          <span class="font-bold">{{ user.name }}</span>
          <span class="text-sm opacity-70">
            {{ user.role
            }}<template v-if="user.rides !== undefined"> · {{ user.rides }} rides</template>
          </span>
        </Button>
      </li>
    </ul>
  </section>
</template>
