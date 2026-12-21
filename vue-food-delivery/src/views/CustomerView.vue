<script setup lang="ts">
import { storeToRefs } from 'pinia';
import Button from 'primevue/button';
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import { useToast } from 'primevue/usetoast';
import { computed, ref } from 'vue';
import type { Meal, MealInOrder } from '#shared/types';
import OrdersDisplay from '@/components/OrdersDisplay.vue';
import { useAbilitiesStore } from '@/stores/abilities';
import { useMealsStore } from '@/stores/meals';
import { useOrdersStore } from '@/stores/orders';
import { useUserStore } from '@/stores/user';

const abilities = useAbilitiesStore();
const cart = ref<MealInOrder[]>([]);
const cartTotal = computed(() =>
  cart.value.reduce((sum, { price, quantity }) => price * quantity + sum, 0),
);
const isCreating = ref(false);
const meals = useMealsStore();
const orders = useOrdersStore();
const { permit } = storeToRefs(abilities);
const toast = useToast();
const user = useUserStore();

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
  if (!permit.value.check('create', 'Order', {})) return;
  if (cart.value.length === 0) {
    toast.add({ severity: 'info', summary: 'Add Meals to Cart First', life: 3000 });
    return;
  }
  isCreating.value = true;
  const success = await orders.add(cart.value.map(({ id, quantity }) => ({ id, quantity })));
  isCreating.value = false;
  if (success) {
    cart.value = [];
    toast.add({
      severity: 'success',
      summary: 'Order Placed',
      detail: 'Check Orders Tab',
      life: 7000,
    });
  }
};
</script>

<template>
  <Tabs value="0">
    <TabList>
      <Tab value="0">Cart</Tab>
      <Tab value="1">Orders</Tab>
    </TabList>

    <TabPanels>
      <TabPanel value="0">
        <p v-if="!permit.check('create', 'Order', {})" class="text-center opacity-50 mt-4 mb-8">
          {{ user.current }} may not place orders.
        </p>
        <template v-else>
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
            <p class="flex items-start justify-between mb-6">
              <span class="font-bold">Total</span>
              <span class="text-nowrap font-bold underline"> {{ cartTotal }} 💵 </span>
            </p>
          </div>
          <p class="text-right">
            <Button type="submit" label="Order Now" @click="orderNow" :loading="isCreating" />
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
              <span class="font-bold">{{ meal.name }}</span>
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
        </template>
      </TabPanel>

      <TabPanel value="1">
        <OrdersDisplay />
      </TabPanel>
    </TabPanels>
  </Tabs>
</template>
