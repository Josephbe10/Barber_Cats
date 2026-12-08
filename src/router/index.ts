import { createRouter, createWebHistory } from 'vue-router'
import AdminView from '../views/AdminView.vue'
import BookingView from '../views/BookingView.vue'
import LoyaltyView from '../views/LoyaltyView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      redirect: '/reservar',
    },
    {
      path: '/reservar',
      name: 'reservar',
      component: BookingView,
      meta: { portal: 'client' },
    },
    {
      path: '/tarjeta',
      name: 'tarjeta',
      component: LoyaltyView,
      meta: { portal: 'client' },
    },
    {
      path: '/admin',
      name: 'admin',
      component: AdminView,
      meta: { portal: 'admin' },
    },
  ],
})

export default router
