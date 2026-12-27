import type { RouteRecordRaw } from 'vue-router'

const authRoutes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@auth/views/LoginView.vue'),
    meta: { isPublic: true, title: 'Sign In' },
  },
]

export default authRoutes
