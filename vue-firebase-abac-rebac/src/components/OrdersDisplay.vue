<script setup lang="ts">
import { Form, type FormSubmitEvent } from '@primevue/forms';
import { yupResolver } from '@primevue/forms/resolvers/yup';
import Accordion from 'primevue/accordion';
import AccordionContent from 'primevue/accordioncontent';
import AccordionHeader from 'primevue/accordionheader';
import AccordionPanel from 'primevue/accordionpanel';
import Button from 'primevue/button';
import FloatLabel from 'primevue/floatlabel';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import { useToast } from 'primevue/usetoast';
import { computed, ref } from 'vue';
import * as yup from 'yup';
import type { Order } from '#shared/types';
import { useNow } from '@/lib/now';
import { formatTime } from '@/lib/time';
import { useAuthStore } from '@/stores/auth';
import { useOrdersStore } from '@/stores/orders';

/**
 * The orders, with the buttons of the page's role. The page decides what to show; the backend asks
 * Permit before each action, and a deny shows as a toast.
 */
const { actions = [] } = defineProps<{
  actions?: ReadonlyArray<'fulfill' | 'assign-rider' | 'deliver'>;
}>();

const auth = useAuthStore();
const busy = ref('');
const initialRider = { rider: '' };
const now = useNow();
const orders = useOrdersStore();
const openPanels = computed(() => orders.all.map(({ id }) => id));
const resolver = yupResolver(
  yup.object({ rider: yup.string().required('Required').min(3, '≥ 3 characters.') }),
);
const toast = useToast();

const at = (iso: string | undefined) => (iso ? formatTime(iso, now.value) : '');

const displayOrderDetails = (order: Order) => ({
  'Order Time': at(order.orderTime),
  Customer: order.customerName,
  Vendor: order.vendorName,
  'Fulfilled Time': at(order.fulfilledTime),
  'Rider Assigned': order.rider ? `${order.rider}, ${at(order.riderAssignedTime)}` : '',
  'Delivered Time': at(order.deliveredTime),
  'Delivered By': order.deliveredBy ?? '',
});

/** Runs one action on one order, with that button spinning, and toasts the success. */
const run = async (key: string, summary: string, action: () => Promise<Order | undefined>) => {
  busy.value = key;
  const order = await action();
  busy.value = '';
  if (order) toast.add({ severity: 'success', summary, life: 3000 });
  return order;
};

const fulfill = (order: Order) =>
  run(`fulfill-${order.id}`, 'Order Fulfilled', () => orders.fulfill(order.id));

const deliver = async (order: Order) => {
  const delivered = await run(`deliver-${order.id}`, 'Order Delivered', () =>
    orders.deliver(order.id),
  );
  // A delivery adds one to the rider's rides.
  if (delivered) await auth.refreshProfile();
};

const assignRider = async (e: FormSubmitEvent, order: Order) => {
  const rider = e.values['rider'];
  if (!e.valid || typeof rider !== 'string') return;
  await run(`assign-${order.id}`, 'Rider Assigned', () => orders.assignRider(order.id, rider));
};
</script>

<template>
  <p v-if="orders.all.length == 0" class="text-center opacity-30 mt-4 mb-8">No Orders Yet.</p>

  <Accordion :value="openPanels" multiple>
    <AccordionPanel v-for="order of orders.all" :key="order.id" :value="order.id">
      <AccordionHeader>
        <div class="grow flex justify-between mr-4">
          <h3>Order #{{ order.id }}</h3>
          <span> {{ order.grandTotal }} 💵 </span>
        </div>
      </AccordionHeader>
      <AccordionContent>
        <div class="max-w-xs">
          <div
            class="flex items-start justify-between mb-1 text-sm"
            v-for="{ id, quantity, name, price } of order.meals"
            :key="id"
          >
            <p>
              <span>{{ name }}</span>
              <span v-if="quantity > 1" class="ml-1 opacity-75"> (x{{ quantity }}) </span>
            </p>
            <span class="text-nowrap">{{ price * quantity }} 💵</span>
          </div>
          <p class="flex items-start justify-between text-sm mb-1">
            <span>Total Price</span>
            <span class="text-nowrap underline">{{ order.totalPrice }} 💵</span>
          </p>
          <p class="flex items-start justify-between text-sm mb-1">
            <span>Delivery Fee</span>
            <span v-if="order.deliveryFee" class="text-nowrap">{{ order.deliveryFee }} 💵</span>
            <span v-else class="text-nowrap font-bold text-green-600">FREE</span>
          </p>
          <p class="flex items-start justify-between mb-2">
            <span>Grand Total</span>
            <span class="text-nowrap font-bold underline">{{ order.grandTotal }} 💵</span>
          </p>
        </div>
        <ul class="border-b mb-3">
          <li
            v-for="(value, key) in displayOrderDetails(order)"
            :key="key"
            class="border border-b-0 text-sm"
          >
            <span class="bg-gray-500/25 w-36 py-1 px-2 inline-block border-r"> {{ key }}: </span>
            <span class="inline-block py-1 px-2">{{ value }}</span>
          </li>
        </ul>

        <div class="flex flex-wrap justify-end gap-4">
          <Button
            label="Fulfill"
            v-if="actions.includes('fulfill') && !order.fulfilledTime"
            :loading="busy === `fulfill-${order.id}`"
            @click="fulfill(order)"
          />
          <Button
            label="Deliver"
            v-if="actions.includes('deliver') && !order.deliveredTime"
            :loading="busy === `deliver-${order.id}`"
            @click="deliver(order)"
          />
          <Form
            v-slot="$form"
            :initial-values="initialRider"
            :resolver
            @submit="(e: FormSubmitEvent) => assignRider(e, order)"
            v-if="actions.includes('assign-rider') && !order.riderAssignedTime"
            class="flex gap-4 items-end"
          >
            <div class="flex flex-col gap-1">
              <FloatLabel variant="in">
                <InputText :id="`rider-${order.id}`" name="rider" type="text" />
                <label :for="`rider-${order.id}`">Rider</label>
              </FloatLabel>
              <Message
                v-if="$form['rider']?.invalid"
                severity="error"
                size="small"
                variant="simple"
              >
                {{ $form['rider'].error?.message }}
              </Message>
            </div>
            <Button
              type="submit"
              label="Assign"
              :class="$form['rider']?.invalid ? 'mb-6' : ''"
              :loading="busy === `assign-${order.id}`"
            />
          </Form>
        </div>
      </AccordionContent>
    </AccordionPanel>
  </Accordion>
</template>
