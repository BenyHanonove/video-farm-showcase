import type { RouteRecordRaw } from 'vue-router'

const promptRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/prompts',
    name: 'prompts',
    component: () => import('@prompts/views/PromptsView.vue'),
    meta: { title: 'Prompts' },
  },
]

export default promptRoutes
