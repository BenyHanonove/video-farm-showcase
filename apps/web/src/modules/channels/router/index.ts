import type { RouteRecordRaw } from 'vue-router'

const channelRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard',
    name: 'dashboard-home',
    component: () => import('@channels/views/HomeView.vue'),
    meta: { title: 'Home' },
  },
  {
    path: '/dashboard/channels',
    name: 'channels-list',
    component: () => import('@channels/views/ChannelsListView.vue'),
    meta: { title: 'Channels' },
  },
  {
    path: '/dashboard/archived-channels',
    name: 'channels-archived',
    component: () => import('@channels/views/ArchivedChannelsView.vue'),
    meta: { title: 'Archived Channels' },
  },
  {
    path: '/dashboard/channels/:id',
    name: 'channel-detail',
    component: () => import('@channels/views/ChannelDetailView.vue'),
    meta: { title: 'Channel Detail' },
  },
]

export default channelRoutes
