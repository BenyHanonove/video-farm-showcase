import type { RouteRecordRaw } from 'vue-router'

const insightsRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard',
    name: 'dashboard-home',
    component: () => import('@insights/views/DashboardView.vue'),
    meta: { title: 'Dashboard' },
  },
  {
    path: '/dashboard/insights',
    name: 'insights',
    component: () => import('@insights/views/InsightsView.vue'),
    meta: { title: 'Insights' },
  },
]

export default insightsRoutes
