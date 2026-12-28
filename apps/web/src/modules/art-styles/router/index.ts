import type { RouteRecordRaw } from 'vue-router'

const artStyleRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/art-styles',
    name: 'art-styles',
    component: () => import('@art-styles/views/ArtStylesView.vue'),
    meta: { title: 'Art Styles' },
  },
]

export default artStyleRoutes
