import type { RouteRecordRaw } from 'vue-router'

const productionRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/videos',
    name: 'videos-list',
    component: () => import('@production/views/VideosView.vue'),
    meta: { title: 'Videos' },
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
    name: 'operations',
    component: () => import('@production/views/OperationsView.vue'),
    meta: { title: 'Operations' },
  },
]

export default productionRoutes
