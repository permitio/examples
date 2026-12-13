import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import AdminView from '@/views/AdminView.vue';
import CustomerView from '@/views/CustomerView.vue';
import RiderView from '@/views/RiderView.vue';
import SignInView from '@/views/SignInView.vue';
import VendorView from '@/views/VendorView.vue';

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/customer', name: 'customer', component: CustomerView },
    { path: '/rider', name: 'rider', component: RiderView },
    { path: '/vendor', name: 'vendor', component: VendorView },
    { path: '/admin', name: 'admin', component: AdminView },
    { path: '/sign-in', name: 'sign-in', component: SignInView },
    { path: '/:catchAll(.*)', redirect: '/customer' },
  ],
});

// Only signed-in users see the app: everyone else goes to the sign-in page, which a signed-in
// user leaves for the page they came from.
router.beforeEach(async (to, from) => {
  const auth = useAuthStore();
  await auth.ready();
  if (to.name !== 'sign-in' && !auth.isSignedIn) return { name: 'sign-in' };
  if (to.name === 'sign-in' && auth.isSignedIn) {
    return from.name && from.name !== 'sign-in' ? from : { name: 'customer' };
  }
  return true;
});

export default router;
