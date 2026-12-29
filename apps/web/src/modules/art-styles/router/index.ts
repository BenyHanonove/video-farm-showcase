import type { RouteRecordRaw } from 'vue-router'

const artStyleRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/art-styles',
    redirect: '/dashboard/settings?tab=art-styles',
  },
]

export default artStyleRoutes
