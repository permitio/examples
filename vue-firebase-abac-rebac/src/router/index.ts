import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

// Each page loads its own code when first opened.
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/sign-in', name: 'sign-in', component: () => import('@/views/SignInView.vue') },
    { path: '/customer', name: 'customer', component: () => import('@/views/CustomerView.vue') },
    { path: '/rider', name: 'rider', component: () => import('@/views/RiderView.vue') },
    { path: '/vendor', name: 'vendor', component: () => import('@/views/VendorView.vue') },
    { path: '/admin', name: 'admin', component: () => import('@/views/AdminView.vue') },
    { path: '/:catchAll(.*)', redirect: '/customer' },
  ],
});

// Only signed-in users see the app: everyone else goes to the sign-in page, and a signed-in user
// who opens it goes to the page of their role. It waits until Firebase knows who is signed in.
router.beforeEach(async (to) => {
  const auth = useAuthStore();
  await auth.ready;
  if (to.name !== 'sign-in' && !auth.isSignedIn) return { name: 'sign-in' };
  if (to.name === 'sign-in' && auth.isSignedIn) return `/${auth.profile?.roles[0] ?? 'customer'}`;
  return true;
});

export default router;
