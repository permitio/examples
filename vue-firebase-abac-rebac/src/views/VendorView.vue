<script setup lang="ts">
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import { onMounted } from 'vue';
import ManageMeals from '@/components/ManageMeals.vue';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';

const meals = useMealsStore();
const orders = useOrdersStore();
onMounted(() => Promise.all([meals.refresh(), orders.refresh()]));
</script>

<template>
  <Tabs value="orders">
    <TabList>
      <Tab value="orders">Orders</Tab>
      <Tab value="meals">Meals</Tab>
    </TabList>

    <TabPanels>
      <TabPanel value="orders">
        <p class="text-sm opacity-70 my-4">A vendor fulfills only the orders of their meals.</p>
        <OrdersDisplay :actions="['fulfill']" />
      </TabPanel>
      <TabPanel value="meals"><ManageMeals /></TabPanel>
    </TabPanels>
  </Tabs>
</template>
