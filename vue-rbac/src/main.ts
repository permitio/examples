import 'primeicons/primeicons.css';
import '@/assets/main.css';

import Aura from '@primeuix/themes/aura';
import { createPinia } from 'pinia';
import PrimeVue from 'primevue/config';
import Ripple from 'primevue/ripple';
import ToastService from 'primevue/toastservice';
import { createApp } from 'vue';
import App from '@/App.vue';
import router from '@/router';

const app = createApp(App);

app.use(PrimeVue, {
  ripple: true,
  // PrimeVue's styles go in their own CSS layer, below Tailwind's utilities, so a utility class on
  // a PrimeVue component wins.
  theme: {
    preset: Aura,
    options: { cssLayer: { name: 'primevue', order: 'theme, base, primevue' } },
  },
});
app.use(ToastService);
app.directive('ripple', Ripple);
app.use(createPinia());
app.use(router);

app.mount('#app');
