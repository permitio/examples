<script setup lang="ts">
import { onMounted } from 'vue';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useOrdersStore } from '@/stores/orders';

const orders = useOrdersStore();
onMounted(orders.refresh);
</script>

<template>
  <h2 class="text-xl my-4">Orders</h2>
  <p class="text-sm opacity-70 mb-4">
    Riders deliver orders under 500 💵. Orders with free delivery take a rider with 500 rides or
    more.
  </p>
  <OrdersDisplay :actions="['deliver']" />
</template>
