import type { RouteRecordRaw } from 'vue-router'

const promptRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/prompts',
    redirect: '/dashboard/settings?tab=prompts',
  },
]

export default promptRoutes
