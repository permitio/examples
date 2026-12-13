<script setup lang="ts">
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import { ref, watch } from 'vue';
import ActingAs from '@/components/ActingAs.vue';
import ManageMeals from '@/components/ManageMeals.vue';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';

const vendorId = ref('vendor1');
const meals = useMealsStore();
const orders = useOrdersStore();

watch(vendorId, (userId) => Promise.all([orders.refresh(userId), meals.refresh(userId)]), {
  immediate: true,
});
</script>

<template>
  <ActingAs v-model="vendorId" />
  <Tabs value="0">
    <TabList>
      <Tab value="0">Orders</Tab>
      <Tab value="1">Meals</Tab>
    </TabList>

    <TabPanels>
      <TabPanel value="0"><OrdersDisplay :vendor="vendorId" /></TabPanel>
      <TabPanel value="1"><ManageMeals :user-id="vendorId" /></TabPanel>
    </TabPanels>
  </Tabs>
</template>
