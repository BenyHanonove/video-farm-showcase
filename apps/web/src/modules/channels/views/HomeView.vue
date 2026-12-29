<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { type RouteLocationRaw, useRouter } from 'vue-router'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import WorkRow from '@channels/components/WorkRow.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import { InsightsStore } from '@insights/composables/insights.store'
import { ProductionStore } from '@production/composables/production.store'
import { SettingsStore } from '@settings/composables/settings.store'
import { useAppInitialization } from '@shared/composables/app-init.service'
import { usePolling } from '@shared/composables/usePolling.composable'
import { formatNumber, formatUsd } from '@shared/utils/formatters.util'

interface SetupStep {
  key: string
  title: string
  subtitle?: string
  to: RouteLocationRaw
}

const router = useRouter()
const channelsStore = ChannelsStore()
const workStore = WorkStore()
const settingsStore = SettingsStore()
const productionStore = ProductionStore()
const insightsStore = InsightsStore()
const appInit = useAppInitialization()

const createChannelDialog = ref(false)

const channelsLoaded = computed(() => !appInit.initializing.value && !channelsStore.loading)
const hasNoChannels = computed(
  () => channelsLoaded.value && !channelsStore.error && channelsStore.channels.length === 0,
)

const setupSteps = computed<SetupStep[]>(() => {
  const steps: SetupStep[] = []
  if (!settingsStore.keyStatus.configured) {
    steps.push({
      key: 'setup:openrouter-key',
      title: 'Add your OpenRouter key',
      to: { name: 'settings' },
    })
  }
  for (const channel of channelsStore.channels) {
    if (channel.bibleStatus === 'ready') {
      steps.push({
        key: `setup:bible:${channel.id}`,
        title: 'Approve the channel bible',
        subtitle: channel.name,
        to: { name: 'channel-detail', params: { id: channel.id }, query: { tab: 'setup' } },
      })
    }
  }
  return steps
})

const waitingCount = computed(() => setupSteps.value.length + workStore.waiting.length)

const showEmptyWaiting = computed(
  () =>
    !workStore.error &&
    !workStore.loading &&
    setupSteps.value.length === 0 &&
    workStore.waiting.length === 0,
)

const channelName = (channelId: string): string | undefined => channelsStore.get(channelId)?.name

const openChannel = (id: string) => {
  void router.push({ name: 'channel-detail', params: { id } })
}

const openStep = (to: RouteLocationRaw) => {
  void router.push(to)
}

const poller = usePolling(async () => {
  await workStore.loadHome()
  return workStore.inProgress.length > 0
}, 4000)

const load = async () => {
  if (hasNoChannels.value) return
  await workStore.loadHome()
  if (workStore.inProgress.length > 0) {
    poller.start()
  } else {
    poller.stop()
  }
}

const homeLoadedForReadyState = ref(false)

watch(
  [channelsLoaded, hasNoChannels, () => channelsStore.error],
  ([ready, empty, chError]) => {
    if (!ready || chError || empty) {
      poller.stop()
      homeLoadedForReadyState.value = false
      return
    }
    if (!homeLoadedForReadyState.value) {
      homeLoadedForReadyState.value = true
      void load()
    }
  },
  { immediate: true },
)

watch(
  () => workStore.inProgress.length,
  (count) => {
    if (count > 0) poller.start()
    else poller.stop()
  },
)
</script>

<template>
  <template v-if="hasNoChannels">
    <EmptyState
      title="Create your first channel"
      subtitle="Set up a channel, approve its bible, and start reviewing video ideas."
      icon="mdi-television-classic"
    >
      <v-btn color="primary" prepend-icon="mdi-plus" @click="createChannelDialog = true">
        Create your first channel
      </v-btn>
    </EmptyState>
  </template>

  <template v-else>
    <PageHeader title="Home" subtitle="What needs your attention right now" />

    <v-alert v-if="channelsStore.error" type="error" variant="tonal" class="mb-4">
      <div class="d-flex flex-wrap align-center justify-space-between ga-3">
        <span>{{ channelsStore.error }}</span>
        <v-btn size="small" variant="outlined" color="error" @click="channelsStore.fetchChannels()">
          Retry
        </v-btn>
      </div>
    </v-alert>

    <v-progress-linear v-if="workStore.loading" indeterminate color="primary" class="mb-4" />

    <section class="mb-8">
      <h2 class="text-h6 font-weight-bold mb-3">Waiting for you ({{ waitingCount }})</h2>

      <v-alert v-if="workStore.error" type="error" variant="tonal" class="mb-3">
        <div class="d-flex flex-wrap align-center justify-space-between ga-3">
          <span>{{ workStore.error }}</span>
          <v-btn size="small" variant="outlined" color="error" @click="load">Retry</v-btn>
        </div>
      </v-alert>

      <div v-if="setupSteps.length > 0 || workStore.waiting.length > 0" class="d-flex flex-column ga-2">
        <v-card
          v-for="step in setupSteps"
          :key="step.key"
          variant="outlined"
          class="setup-row pa-3 d-flex align-center justify-space-between ga-3"
          @click="openStep(step.to)"
        >
          <div class="min-w-0 flex-grow-1">
            <div class="d-flex flex-wrap align-center ga-2">
              <span class="text-body-1 font-weight-medium text-high-emphasis">
                {{ step.title }}
              </span>
              <span v-if="step.subtitle" class="text-caption text-medium-emphasis">
                {{ step.subtitle }}
              </span>
            </div>
          </div>
          <div class="d-flex align-center ga-2 flex-shrink-0">
            <v-chip color="warning" size="small" variant="tonal" class="font-weight-medium">
              Setup
            </v-chip>
            <v-btn color="primary" variant="tonal" size="small" @click.stop="openStep(step.to)">
              Open
            </v-btn>
          </div>
        </v-card>

        <WorkRow
          v-for="item in workStore.waiting"
          :key="item.key"
          :item="item"
          :channel-name="channelName(item.channelId)"
        />
      </div>

      <v-card v-else-if="showEmptyWaiting" variant="outlined" class="pa-4 text-body-2 text-medium-emphasis">
        Nothing is waiting for you.
      </v-card>
    </section>

    <section class="mb-6">
      <h2 class="text-h6 font-weight-bold mb-3">In progress ({{ workStore.inProgress.length }})</h2>

      <div v-if="workStore.inProgress.length > 0" class="d-flex flex-column ga-2">
        <WorkRow
          v-for="item in workStore.inProgress"
          :key="item.key"
          :item="item"
          :channel-name="channelName(item.channelId)"
        />
      </div>
      <div v-else-if="!workStore.error && !workStore.loading" class="text-body-2 text-medium-emphasis">
        Nothing in progress right now.
      </div>
    </section>

    <div class="text-body-2 text-medium-emphasis">
      <router-link :to="{ name: 'settings', query: { tab: 'usage' } }" class="spend-link">
        Spend: {{ formatUsd(productionStore.costs?.totalUsd) }}
      </router-link>
      <span> · Views (28 days): {{ formatNumber(insightsStore.totalViews) }}</span>
    </div>
  </template>

  <CreateChannelDialog v-model="createChannelDialog" @created="openChannel" />
</template>

<style scoped>
.setup-row {
  cursor: pointer;
  transition: border-color 0.15s ease;
}

.setup-row:hover {
  border-color: rgb(var(--v-theme-primary));
}

.spend-link {
  color: inherit;
  text-decoration: underline;
}
</style>
