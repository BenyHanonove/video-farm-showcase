import type { RouteRecordRaw } from 'vue-router'

const productionRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/videos',
    redirect: '/dashboard',
  },
  {
    path: '/dashboard/channels/:id/videos/:videoId',
    name: 'video',
    component: () => import('@production/views/VideoView.vue'),
    meta: { title: 'Video' },
  },
  {
    path: '/dashboard/videos/:videoId',
    name: 'video-legacy',
    alias: '/dashboard/videos/:videoId/script',
    component: () => import('@production/views/VideoView.vue'),
    meta: { title: 'Video' },
  },
  {
    path: '/dashboard/operations',
    redirect: '/dashboard/settings?tab=usage',
  },
]

export default productionRoutes
