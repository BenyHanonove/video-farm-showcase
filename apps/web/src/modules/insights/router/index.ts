import type { RouteRecordRaw } from 'vue-router'

const insightsRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/insights',
    name: 'insights',
    component: () => import('@insights/views/InsightsView.vue'),
    meta: { title: 'Insights' },
  },
]

export default insightsRoutes
