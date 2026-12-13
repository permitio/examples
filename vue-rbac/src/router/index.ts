import { createRouter, createWebHistory } from 'vue-router';
import AdminView from '@/views/AdminView.vue';
import CustomerView from '@/views/CustomerView.vue';
import RiderView from '@/views/RiderView.vue';
import VendorView from '@/views/VendorView.vue';

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/customer', name: 'customer', component: CustomerView },
    { path: '/rider', name: 'rider', component: RiderView },
    { path: '/vendor', name: 'vendor', component: VendorView },
    { path: '/admin', name: 'admin', component: AdminView },
    { path: '/:catchAll(.*)', redirect: '/customer' },
  ],
});

export default router;
