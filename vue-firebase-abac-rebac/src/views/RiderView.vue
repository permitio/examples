<script setup lang="ts">
import { onMounted } from 'vue';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useOrdersStore } from '@/stores/orders';

const orders = useOrdersStore();

onMounted(() => orders.refresh());
</script>

<template>
  <h2 class="text-xl my-4">Orders</h2>
  <OrdersDisplay rider />
</template>
