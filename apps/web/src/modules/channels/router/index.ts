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
    redirect: '/dashboard/channels?filter=archived',
  },
  {
    path: '/dashboard/channels/:id',
    name: 'channel-detail',
    component: () => import('@channels/views/ChannelDetailView.vue'),
    meta: { title: 'Channel Detail' },
  },
]

export default channelRoutes
