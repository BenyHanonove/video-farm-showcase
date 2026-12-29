import type { RouteRecordRaw } from 'vue-router'

const pitchRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/pitches',
    redirect: (to) =>
      typeof to.query.channelId === 'string' && to.query.channelId
        ? { path: `/dashboard/channels/${to.query.channelId}`, query: { stage: 'idea' } }
        : '/dashboard',
  },
  {
    path: '/dashboard/channels/:id/ideas/:pitchId',
    name: 'idea',
    component: () => import('@pitches/views/IdeaView.vue'),
    meta: { title: 'Idea' },
  },
]

export default pitchRoutes
