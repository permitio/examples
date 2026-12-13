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
import { useOrdersStore } from '@/stores/orders';

/**
 * The page picks which actions to show: `vendor` shows Fulfill, `rider` Deliver, and `admin` all of
 * them and the assign rider form. That only lays out the page: the backend asks Permit before every
 * action, whichever page sends it.
 */
const { admin, rider, vendor } = defineProps<{
  admin?: boolean;
  rider?: boolean;
  vendor?: boolean;
}>();

const isAssigningRider = ref(false);
const isDelivering = ref(false);
const isFulfilling = ref(false);
const initialRider = { rider: '' };
const now = useNow();
const orders = useOrdersStore();
const openPanels = computed(() => orders.all.map(({ id }) => id));
const resolver = yupResolver(
  yup.object({
    rider: yup.string().required('Required').min(3, '≥ 3 characters.'),
  }),
);
const toast = useToast();

const at = (iso: string | undefined) => (iso ? formatTime(iso, now.value) : '');

const displayOrderDetails = (order: Order) => ({
  'Order Time': at(order.orderTime),
  Customer: order.customer,
  Vendor: order.vendor,
  'Fulfilled Time': at(order.fulfilledTime),
  'Rider Assigned Time': at(order.riderAssignedTime),
  Rider: order.rider ?? '',
  'Delivered Time': at(order.deliveredTime),
});

const fulfill = async (orderId: number) => {
  isFulfilling.value = true;
  const order = await orders.fulfill(orderId);
  isFulfilling.value = false;
  if (order) toast.add({ severity: 'success', summary: 'Order Fulfilled', life: 3000 });
};

const assignRider = async (e: FormSubmitEvent, orderId: number) => {
  const assigned = e.values['rider'];
  if (e.valid && typeof assigned === 'string') {
    isAssigningRider.value = true;
    const order = await orders.assignRider(orderId, assigned);
    isAssigningRider.value = false;
    if (order) toast.add({ severity: 'success', summary: 'Assigned Rider', life: 3000 });
  }
};

const deliver = async (orderId: number) => {
  isDelivering.value = true;
  const order = await orders.deliver(orderId);
  isDelivering.value = false;
  if (order) toast.add({ severity: 'success', summary: 'Order Delivered', life: 3000 });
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
          <p class="flex items-start justify-between mb-1 text-sm">
            <span>Meals</span>
            <span class="text-nowrap"> {{ order.totalPrice }} 💵 </span>
          </p>
          <p class="flex items-start justify-between mb-1 text-sm">
            <span>Delivery</span>
            <span class="text-nowrap">
              {{ order.deliveryFee === 0 ? 'Free' : `${order.deliveryFee} 💵` }}
            </span>
          </p>
          <p class="flex items-start justify-between mb-2">
            <span>Total</span>
            <span class="text-nowrap font-bold underline"> {{ order.grandTotal }} 💵 </span>
          </p>
        </div>
        <ul class="border-b mb-3">
          <li
            v-for="(value, key) in displayOrderDetails(order)"
            :key="key"
            class="border border-b-0 text-sm"
          >
            <span class="bg-gray-500/25 w-32 py-1 px-2 inline-block align-top border-r">
              {{ key }}:
            </span>
            <span class="inline-block align-top py-1 px-2">{{ value }}</span>
          </li>
        </ul>

        <div class="flex flex-wrap justify-end gap-4">
          <Button
            type="submit"
            label="Fulfill"
            v-if="!order.fulfilledTime && (vendor || admin)"
            @click="fulfill(order.id)"
            :loading="isFulfilling"
          />
          <Button
            type="submit"
            label="Deliver"
            v-if="!order.deliveredTime && (rider || admin)"
            @click="deliver(order.id)"
            :loading="isDelivering"
          />
          <Form
            v-slot="$form"
            :initial-values="initialRider"
            :resolver
            @submit="(e: FormSubmitEvent) => assignRider(e, order.id)"
            v-if="admin && !order.riderAssignedTime"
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
              :loading="isAssigningRider"
            />
          </Form>
        </div>
      </AccordionContent>
    </AccordionPanel>
  </Accordion>
</template>
