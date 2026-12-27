import type { RouteRecordRaw } from 'vue-router'

const settingsRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/settings',
    name: 'settings',
    component: () => import('@settings/views/SettingsView.vue'),
    meta: { title: 'Settings' },
  },
]

export default settingsRoutes
