import { createApp } from 'vue'
import '@mdi/font/css/materialdesignicons.css'
import 'vuetify/styles'
import '@/styles/main.css'

import App from './App.vue'
import router from '@router'
import { pinia, AuthStore } from '@stores'
import { vuetify } from '@plugins'
import { configureAuthHttpHooks } from '@shared/repository/api'

import PageHeader from '@shared/components/layout/PageHeader.vue'
import StatusChip from '@shared/components/data/StatusChip.vue'
import MetricCard from '@shared/components/data/MetricCard.vue'
import EmptyState from '@shared/components/data/EmptyState.vue'

const app = createApp(App)

app.use(pinia)
app.use(vuetify)

// Global shared UI components (bar-ops-dashboard pattern)
app.component('PageHeader', PageHeader)
app.component('StatusChip', StatusChip)
app.component('MetricCard', MetricCard)
app.component('EmptyState', EmptyState)

// Wire Cognito Access token and single-flight 401 refresh into all four service axios clients
const authStore = AuthStore(pinia)
configureAuthHttpHooks({
  getAccessToken: () => authStore.accessToken,
  refreshAccessToken: () => authStore.refreshSession(),
  onUnauthorized: () => {
    authStore.logout()
    void router.push({ name: 'login' })
  },
})

app.use(router)
void router.isReady().then(() => {
  app.mount('#app')
})
