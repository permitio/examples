<script setup lang="ts">
import Select from 'primevue/select';
import { DEMO_USERS } from '#shared/demo';

/**
 * The user a page acts as. Each page starts as the demo user of its role; pick another to see
 * Permit deny that user's requests.
 */
const userId = defineModel<string>({ required: true });
const users = DEMO_USERS.map((user) => user.key);
</script>

<template>
  <div class="flex items-center gap-3 mb-2">
    <label id="acting-as-label" for="acting-as" class="font-bold">Acting as</label>
    <Select
      v-model="userId"
      :options="users"
      input-id="acting-as"
      aria-labelledby="acting-as-label"
      class="w-36"
    />
  </div>
</template>
