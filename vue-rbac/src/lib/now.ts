import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

/** The current time, updated every 30 seconds while the component is mounted. */
export function useNow(): Ref<Date> {
  const now = ref(new Date());
  let timer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    timer = setInterval(() => (now.value = new Date()), 30_000);
  });
  onBeforeUnmount(() => clearInterval(timer));
  return now;
}
