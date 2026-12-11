import { createRouter, createWebHistory } from 'vue-router';

// Each page loads its own code when first opened.
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/customer', name: 'customer', component: () => import('@/views/CustomerView.vue') },
    { path: '/rider', name: 'rider', component: () => import('@/views/RiderView.vue') },
    { path: '/vendor', name: 'vendor', component: () => import('@/views/VendorView.vue') },
    { path: '/admin', name: 'admin', component: () => import('@/views/AdminView.vue') },
    { path: '/:catchAll(.*)', redirect: '/customer' },
  ],
});

export default router;
