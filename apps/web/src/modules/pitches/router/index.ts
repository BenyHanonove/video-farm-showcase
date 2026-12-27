import type { RouteRecordRaw } from 'vue-router'

const pitchRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/pitches',
    name: 'pitches-list',
    component: () => import('@pitches/views/PitchesView.vue'),
    meta: { title: 'Pitches' },
  },
]

export default pitchRoutes
