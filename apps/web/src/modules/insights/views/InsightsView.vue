<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { InsightsStore } from '@insights/composables/insights.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { formatNumber, formatPercent, formatUsd } from '@shared/utils/formatters.util'

const channelsStore = ChannelsStore()
const insightsStore = InsightsStore()
const snackbar = SnackbarStore()

const days = ref(28)
const selectedChannelId = ref<string | undefined>(undefined)
const busy = ref(false)

const leaderboardHeaders = [
  { title: 'Video ID', key: 'videoId' },
  { title: 'Channel', key: 'channelId' },
  { title: 'Views', key: 'views' },
  { title: 'Avg View %', key: 'avgViewPercentage' },
  { title: 'CTR', key: 'impressionsCtr' },
]

const channelMetricsHeaders = [
  { title: 'Date', key: 'date' },
  { title: 'Views', key: 'views' },
  { title: 'Watch Min', key: 'estimatedMinutesWatched' },
  { title: 'Subs +/-', key: 'subs' },
  { title: 'CTR', key: 'impressionsCtr' },
  { title: 'Revenue', key: 'estimatedRevenueUsd' },
]

const channelName = (id: string) => channelsStore.get(id)?.name ?? id

const loadSummary = async () => {
  await insightsStore.fetchSummary(days.value)
}

const loadChannelMetrics = async () => {
  if (!selectedChannelId.value) return
  await insightsStore.fetchChannelMetrics(selectedChannelId.value)
}

const handleLinkYoutube = async () => {
  if (!selectedChannelId.value) return
  busy.value = true
  const res = await insightsStore.linkYoutube(selectedChannelId.value)
  busy.value = false
  if (res?.authorizeUrl) {
    window.open(res.authorizeUrl, '_blank', 'noopener,noreferrer')
    snackbar.info('Opened YouTube OAuth authorization in a new tab')
  } else if (res) {
    snackbar.success('YouTube channel linked')
    await channelsStore.fetchChannels()
  } else if (insightsStore.error) {
    snackbar.error(insightsStore.error)
  }
}

const handleUnlinkYoutube = async () => {
  if (!selectedChannelId.value) return
  busy.value = true
  const ok = await insightsStore.unlinkYoutube(selectedChannelId.value)
  busy.value = false
  if (ok) {
    snackbar.info('YouTube channel unlinked')
    await channelsStore.fetchChannels()
  } else if (insightsStore.error) {
    snackbar.error(insightsStore.error)
  }
}

const handleSyncYoutube = async () => {
  if (!selectedChannelId.value) return
  busy.value = true
  const ok = await insightsStore.syncYoutube(selectedChannelId.value)
  busy.value = false
  if (ok) {
    snackbar.success('YouTube sync triggered')
    await loadChannelMetrics()
  } else if (insightsStore.error) {
    snackbar.error(insightsStore.error)
  }
}

onMounted(() => {
  if (!insightsStore.summary && !insightsStore.loading) {
    void loadSummary()
  }
})
</script>

<template>
  <PageHeader title="Insights & YouTube" subtitle="Channel analytics, video leaderboard, and YouTube OAuth sync">
    <template #actions>
      <v-chip-group v-model="days" mandatory color="primary" @update:model-value="loadSummary">
        <v-chip :value="7" variant="tonal">7d</v-chip>
        <v-chip :value="28" variant="tonal">28d</v-chip>
        <v-chip :value="90" variant="tonal">90d</v-chip>
        <v-chip :value="365" variant="tonal">365d</v-chip>
      </v-chip-group>
    </template>
  </PageHeader>

  <v-progress-linear
    v-if="insightsStore.loading || insightsStore.loadingChannelMetrics"
    indeterminate
    color="primary"
    class="mb-4"
  />

  <v-alert v-if="insightsStore.error" type="error" variant="tonal" class="mb-4">
    {{ insightsStore.error }}
  </v-alert>

  <!-- 3 KPI Cards -->
  <v-row align="stretch" class="mb-4">
    <template v-if="insightsStore.loading && !insightsStore.summary">
      <v-col v-for="n in 3" :key="n" cols="12" sm="4">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </template>
    <template v-else>
      <v-col cols="12" sm="4">
        <MetricCard
          title="Total Views"
          :value="formatNumber(insightsStore.totalViews)"
          :subtitle="`Last ${days} days`"
          badge="YouTube"
          icon="mdi-eye-outline"
          color="primary"
        />
      </v-col>
      <v-col cols="12" sm="4">
        <MetricCard
          title="Estimated Revenue"
          :value="formatUsd(insightsStore.totalRevenueUsd)"
          :subtitle="`Last ${days} days`"
          badge="USD"
          icon="mdi-cash-multiple"
          color="success"
        />
      </v-col>
      <v-col cols="12" sm="4">
        <MetricCard
          title="Leaderboard Videos"
          :value="insightsStore.summary?.leaderboard.length ?? 0"
          subtitle="Tracked published videos"
          badge="Metrics"
          icon="mdi-trophy-outline"
          color="warning"
        />
      </v-col>
    </template>
  </v-row>

  <!-- YouTube Connection & Daily Channel Metrics -->
  <v-card class="pa-4 mb-6">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
      <div>
        <div class="text-h6 font-weight-bold">YouTube Connection &amp; Daily Metrics</div>
        <div class="text-caption text-medium-emphasis">Connect OAuth and pull channel performance</div>
      </div>
      <div class="d-flex flex-wrap align-center ga-2">
        <v-select
          v-model="selectedChannelId"
          :items="channelsStore.channels"
          item-title="name"
          item-value="id"
          label="Channel"
          density="compact"
          clearable
          min-width="200"
          @update:model-value="loadChannelMetrics"
        />
        <v-btn color="primary" prepend-icon="mdi-youtube" :loading="busy" :disabled="!selectedChannelId" @click="handleLinkYoutube">
          Link YouTube
        </v-btn>
        <v-btn color="secondary" variant="tonal" prepend-icon="mdi-sync" :loading="busy" :disabled="!selectedChannelId" @click="handleSyncYoutube">
          Sync Now
        </v-btn>
        <v-btn color="error" variant="tonal" prepend-icon="mdi-link-off" :loading="busy" :disabled="!selectedChannelId" @click="handleUnlinkYoutube">
          Unlink
        </v-btn>
      </div>
    </div>

    <v-skeleton-loader
      v-if="selectedChannelId && insightsStore.loadingChannelMetrics && insightsStore.channelMetrics.length === 0"
      type="table-heading, table-row@4"
    />

    <v-data-table
      v-else-if="selectedChannelId"
      :headers="channelMetricsHeaders"
      :items="insightsStore.channelMetrics"
      :loading="insightsStore.loadingChannelMetrics"
      density="comfortable"
    >
      <template #item.views="{ item }">{{ formatNumber(item.views) }}</template>
      <template #item.subs="{ item }">+{{ item.subscribersGained }} / -{{ item.subscribersLost }}</template>
      <template #item.impressionsCtr="{ item }">{{ formatPercent(item.impressionsCtr) }}</template>
      <template #item.estimatedRevenueUsd="{ item }">{{ formatUsd(item.estimatedRevenueUsd) }}</template>
    </v-data-table>

    <div v-else class="text-body-2 text-medium-emphasis text-center py-4">
      Select a channel above to manage its YouTube OAuth connection or inspect daily metrics.
    </div>
  </v-card>

  <!-- Video Leaderboard -->
  <v-card class="pa-4">
    <div class="d-flex align-center justify-space-between mb-3">
      <div>
        <div class="text-h6 font-weight-bold">Video Leaderboard</div>
        <div class="text-caption text-medium-emphasis">Top performing videos in the selected window</div>
      </div>
    </div>
    <v-divider class="mb-2" />
    <v-skeleton-loader
      v-if="insightsStore.loading && !insightsStore.summary"
      type="table-heading, table-row@5"
    />
    <v-data-table
      v-else
      :headers="leaderboardHeaders"
      :items="insightsStore.summary?.leaderboard ?? []"
      :loading="insightsStore.loading"
      density="comfortable"
    >
      <template #item.channelId="{ item }">{{ channelName(item.channelId) }}</template>
      <template #item.views="{ item }">{{ formatNumber(item.views) }}</template>
      <template #item.avgViewPercentage="{ item }">{{ formatPercent(item.avgViewPercentage) }}</template>
      <template #item.impressionsCtr="{ item }">{{ formatPercent(item.impressionsCtr) }}</template>
    </v-data-table>
  </v-card>
</template>
