import type { RouteRecordRaw } from 'vue-router'

const pitchRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/pitches',
    name: 'pitches-list',
    component: () => import('@pitches/views/PitchesView.vue'),
    meta: { title: 'Pitches' },
  },
  {
    path: '/dashboard/channels/:id/ideas/:pitchId',
    name: 'idea',
    component: () => import('@pitches/views/IdeaView.vue'),
    meta: { title: 'Idea' },
  },
]

export default pitchRoutes
