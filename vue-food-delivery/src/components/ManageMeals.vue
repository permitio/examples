<script setup lang="ts">
import { Form, type FormSubmitEvent } from '@primevue/forms';
import { yupResolver } from '@primevue/forms/resolvers/yup';
import { storeToRefs } from 'pinia';
import Button from 'primevue/button';
import FloatLabel from 'primevue/floatlabel';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import { useToast } from 'primevue/usetoast';
import { ref } from 'vue';
import * as yup from 'yup';
import { useAbilitiesStore } from '@/stores/abilities';
import { useMealsStore } from '@/stores/meals';
import { useUserStore } from '@/stores/user';

const abilities = useAbilitiesStore();
const { permit } = storeToRefs(abilities);
const initialValues = { name: '', price: '' };
const isCreating = ref(false);
const meals = useMealsStore();
const schema = yup.object({
  name: yup.string().required('Required').min(3, '≥ 3 characters.').max(60, '≤ 60 characters.'),
  price: yup
    .number()
    .typeError('Should be Numeric')
    .required('Required')
    .moreThan(0, 'Greater Than Zero'),
});
const resolver = yupResolver(schema);
const toast = useToast();
const user = useUserStore();

const onFormSubmit = async (e: FormSubmitEvent) => {
  if (e.valid && permit.value.check('create', 'Meal', {})) {
    const { name, price } = schema.cast(e.values);
    isCreating.value = true;
    const success = await meals.add({ name, price });
    isCreating.value = false;
    if (success) {
      toast.add({ severity: 'success', summary: 'Meal Created', life: 3000 });
      e.reset();
    }
  }
};
</script>

<template>
  <Form
    v-slot="$form"
    :initial-values
    :resolver
    @submit="onFormSubmit"
    v-if="permit.check('create', 'Meal', {})"
  >
    <h3 class="text-xl my-4">Create Meal</h3>
    <div class="flex gap-4 max-[512px]:flex-col mb-6">
      <div class="flex flex-col gap-1">
        <FloatLabel variant="in">
          <InputText id="meal-name" name="name" type="text" fluid />
          <label for="meal-name">Name</label>
        </FloatLabel>
        <Message v-if="$form['name']?.invalid" severity="error" size="small" variant="simple">
          {{ $form['name'].error?.message }}
        </Message>
      </div>
      <div class="flex flex-col gap-1">
        <FloatLabel variant="in">
          <InputText id="meal-price" name="price" type="text" inputmode="decimal" fluid />
          <label for="meal-price">Price</label>
        </FloatLabel>
        <Message v-if="$form['price']?.invalid" severity="error" size="small" variant="simple">
          {{ $form['price'].error?.message }}
        </Message>
      </div>
    </div>
    <p class="text-right">
      <Button type="submit" label="Create" :loading="isCreating" />
    </p>
  </Form>
  <div class="mt-12 mb-8 h-0.5 bg-gray-500/10"></div>
  <h3 class="text-xl mb-4">Meals</h3>
  <p v-if="!permit.check('read', 'Meal', {})" class="text-center opacity-50 mt-4 mb-8">
    {{ user.current }} may not read meals.
  </p>
  <p v-else-if="meals.all.length == 0" class="text-center opacity-30 mt-4 mb-8">
    No Meals. Create Them.
  </p>
  <template v-else>
    <div
      class="flex items-start border border-gray-500/25 rounded-lg px-4 py-3 mb-4"
      v-for="{ id, name, price, vendor } of meals.all"
      :key="id"
    >
      <p class="grow flex justify-between">
        <span>
          <span class="font-bold">{{ name }}</span>
          <span class="ml-2 text-sm opacity-60">{{ vendor }}</span>
        </span>
        <span class="text-nowrap">{{ price }} 💵</span>
      </p>
      <div class="bg-gray-500/10 ml-3 self-stretch w-0.5"></div>
      <Button
        v-if="permit.check('delete', 'Meal', {})"
        severity="contrast"
        variant="text"
        icon="pi pi-trash"
        :aria-label="`Delete ${name}`"
        class="text-red-500 px-2 py-0 -mr-3"
        @click="meals.remove(id)"
      />
    </div>
  </template>
</template>
