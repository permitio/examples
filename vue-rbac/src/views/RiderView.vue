<script setup lang="ts">
import { ref, watch } from 'vue';
import ActingAs from '@/components/ActingAs.vue';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useOrdersStore } from '@/stores/orders';

const riderId = ref('rider1');
const orders = useOrdersStore();

watch(riderId, (userId) => orders.refresh(userId), { immediate: true });
</script>

<template>
  <ActingAs v-model="riderId" />
  <h2 class="text-xl my-4">Orders</h2>
  <OrdersDisplay :rider="riderId" />
</template>
