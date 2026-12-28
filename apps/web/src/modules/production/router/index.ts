import type { RouteRecordRaw } from 'vue-router'

const productionRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/videos',
    name: 'videos-list',
    component: () => import('@production/views/VideosView.vue'),
    meta: { title: 'Videos' },
  },
  {
    path: '/dashboard/videos/:id/script',
    name: 'video-script',
    component: () => import('@production/views/ScriptReviewView.vue'),
    meta: { title: 'Script review' },
  },
  {
    path: '/dashboard/operations',
    name: 'operations',
    component: () => import('@production/views/OperationsView.vue'),
    meta: { title: 'Operations' },
  },
]

export default productionRoutes
