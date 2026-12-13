<script setup lang="ts">
import Button from 'primevue/button';
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import { useToast } from 'primevue/usetoast';
import { computed, onMounted, ref } from 'vue';
import { DELIVERY_FEE, FREE_DELIVERY_FROM } from '#shared/demo';
import type { Meal, MealInOrder } from '#shared/types';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';

const cart = ref<MealInOrder[]>([]);
const cartTotal = computed(() =>
  cart.value.reduce((sum, { price, quantity }) => price * quantity + sum, 0),
);
const isCreating = ref(false);
const meals = useMealsStore();
const orders = useOrdersStore();
const tab = ref('cart');
const toast = useToast();

onMounted(() => Promise.all([meals.refresh(), orders.refresh()]));

const inCart = (meal: Meal) => cart.value.find(({ id }) => meal.id === id);

const addToCart = (meal: Meal) => {
  const line = inCart(meal);
  if (line) {
    line.quantity++;
  } else {
    cart.value.push({ ...meal, quantity: 1 });
  }
};

const removeFromCart = (meal: Meal) => {
  const line = inCart(meal);
  if (line === undefined) return;
  if (line.quantity === 1) {
    cart.value = cart.value.filter(({ id }) => id !== meal.id);
  } else {
    line.quantity--;
  }
};

const orderNow = async () => {
  if (cart.value.length === 0) {
    toast.add({ severity: 'info', summary: 'Add Meals to Cart First', life: 3000 });
    return;
  }
  isCreating.value = true;
  const order = await orders.add(cart.value.map(({ id, quantity }) => ({ id, quantity })));
  isCreating.value = false;
  if (order === undefined) return;
  cart.value = [];
  tab.value = 'orders';
  const free = order.deliveryFee === 0;
  toast.add({
    severity: 'success',
    summary: free ? 'Order Placed with Free Delivery' : 'Order Placed',
    detail: `Order #${order.id}: ${order.grandTotal} 💵`,
    life: 7000,
  });
};
</script>

<template>
  <Tabs v-model:value="tab">
    <TabList>
      <Tab value="cart">Cart</Tab>
      <Tab value="orders">Orders</Tab>
    </TabList>

    <TabPanels>
      <TabPanel value="cart">
        <h3 class="text-xl my-4">Cart</h3>
        <p v-if="cart.length == 0" class="text-center opacity-30 mb-8">Empty Cart. Add Meals.</p>
        <div v-else class="max-w-xs">
          <div
            class="flex items-start justify-between mb-2"
            v-for="{ id, quantity, name, price } of cart"
            :key="id"
          >
            <p>
              <span>{{ name }}</span>
              <span v-if="quantity > 1" class="ml-1 opacity-75 text-sm"> (x{{ quantity }}) </span>
            </p>
            <span class="text-nowrap">{{ price * quantity }} 💵</span>
          </div>
          <p class="flex items-start justify-between mb-2">
            <span class="font-bold">Total Price</span>
            <span class="text-nowrap font-bold underline"> {{ cartTotal }} 💵 </span>
          </p>
        </div>
        <p class="text-sm opacity-70 mb-6 max-w-xs">
          Delivery costs {{ DELIVERY_FEE }} 💵. From {{ FREE_DELIVERY_FROM }} 💵 it is free, when
          Permit allows it: the server decides as it places the order.
        </p>
        <p class="text-right">
          <Button label="Order Now" @click="orderNow" :loading="isCreating" />
        </p>
        <div class="mt-12 mb-8 h-0.5 bg-gray-500/10"></div>
        <h3 class="text-xl mb-4">Meals</h3>
        <p v-if="meals.all.length == 0" class="text-center opacity-30 mt-4 mb-8">No Meals Yet.</p>
        <div
          class="flex items-start border border-gray-500/25 rounded-lg px-4 py-3 mb-4 md:max-w-md"
          v-for="meal of meals.all"
          :key="meal.id"
        >
          <p class="grow flex justify-between">
            <span>
              <span class="font-bold">{{ meal.name }}</span>
              <span class="ml-2 text-sm opacity-60">{{ meal.vendorName }}</span>
            </span>
            <span class="text-nowrap">{{ meal.price }} 💵</span>
          </p>
          <div class="bg-gray-500/10 ml-3 self-stretch w-0.5"></div>
          <Button
            severity="contrast"
            variant="text"
            icon="pi pi-plus"
            :aria-label="`Add ${meal.name}`"
            class="text-primary px-2 py-0 -mr-3"
            @click="addToCart(meal)"
          />
          <Button
            :disabled="inCart(meal) === undefined"
            severity="contrast"
            variant="text"
            icon="pi pi-minus"
            :aria-label="`Remove ${meal.name}`"
            class="text-red-500 px-2 py-0 -mr-3"
            @click="removeFromCart(meal)"
          />
        </div>
      </TabPanel>

      <TabPanel value="orders">
        <OrdersDisplay />
      </TabPanel>
    </TabPanels>
  </Tabs>
</template>
