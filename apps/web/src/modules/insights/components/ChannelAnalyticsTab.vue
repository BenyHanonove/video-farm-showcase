<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { WorkStore } from '@channels/composables/work.store'
import type { IChannel } from '@channels/types/IChannel.types'
import { videoTitle } from '@channels/utils/workflow.util'
import { InsightsStore } from '@insights/composables/insights.store'
import { formatNumber, formatPercent, formatUsd } from '@shared/utils/formatters.util'

const props = defineProps<{
  channel: IChannel
}>()

const insightsStore = InsightsStore()
const workStore = WorkStore()

const days = ref(28)

const channelMetricsHeaders = [
  { title: 'Date', key: 'date' },
  { title: 'Views', key: 'views' },
  { title: 'Watch Min', key: 'estimatedMinutesWatched' },
  { title: 'Subs +/-', key: 'subs' },
  { title: 'CTR', key: 'impressionsCtr' },
  { title: 'Revenue', key: 'estimatedRevenueUsd' },
]

const leaderboardHeaders = [
  { title: 'Video', key: 'videoTitle' },
  { title: 'Views', key: 'views' },
  { title: 'Avg View %', key: 'avgViewPercentage' },
  { title: 'CTR', key: 'impressionsCtr' },
]

const pitchById = computed(() => new Map(workStore.channelPitches.map((p) => [p.id, p])))

const resolveVideoTitle = (videoId: string): string => {
  const match = workStore.channelVideos.find(
    (v) => v.channelId === props.channel.id && (v.id === videoId || v.youtubeVideoId === videoId),
  )
  if (!match) return 'Untitled video'
  return videoTitle(match, pitchById.value.get(match.pitchId))
}

const channelMetricsRows = computed(() =>
  insightsStore.channelMetrics.filter((m) => m.channelId === props.channel.id),
)

const leaderboardRows = computed(() =>
  (insightsStore.summary?.leaderboard ?? [])
    .filter((entry) => entry.channelId === props.channel.id)
    .map((entry) => ({
      ...entry,
      videoTitle: resolveVideoTitle(entry.videoId),
    })),
)

const loadSummary = async () => {
  await insightsStore.fetchSummary(days.value)
}

const loadChannelMetrics = async () => {
  await insightsStore.fetchChannelMetrics(props.channel.id)
}

const ensureVideosLoaded = () => {
  if (workStore.loadedChannelId !== props.channel.id && !workStore.loadingChannel) {
    void workStore.loadChannel(props.channel.id)
  }
}

const loadAll = () => {
  void loadSummary()
  void loadChannelMetrics()
  ensureVideosLoaded()
}

watch(() => props.channel.id, loadAll)
onMounted(loadAll)
</script>

<template>
  <div class="d-flex flex-column ga-6">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3">
      <div class="text-body-2 text-medium-emphasis">Performance metrics for {{ channel.name }}</div>
      <v-chip-group v-model="days" mandatory color="primary" @update:model-value="loadSummary">
        <v-chip :value="7" variant="tonal">7d</v-chip>
        <v-chip :value="28" variant="tonal">28d</v-chip>
        <v-chip :value="90" variant="tonal">90d</v-chip>
        <v-chip :value="365" variant="tonal">365d</v-chip>
      </v-chip-group>
    </div>

    <v-progress-linear
      v-if="insightsStore.loading || insightsStore.loadingChannelMetrics"
      indeterminate
      color="primary"
    />

    <v-alert v-if="insightsStore.error" type="error" variant="tonal">
      {{ insightsStore.error }}
    </v-alert>

    <!-- Daily Channel Metrics -->
    <v-card class="pa-4">
      <div class="mb-4">
        <div class="text-h6 font-weight-bold">Daily Channel Metrics</div>
        <div class="text-caption text-medium-emphasis">Daily views, watch time, subscribers, CTR, and revenue</div>
      </div>

      <v-skeleton-loader
        v-if="insightsStore.loadingChannelMetrics && channelMetricsRows.length === 0"
        type="table-heading, table-row@4"
      />

      <v-data-table
        v-else
        :headers="channelMetricsHeaders"
        :items="channelMetricsRows"
        :loading="insightsStore.loadingChannelMetrics"
        density="comfortable"
      >
        <template #item.views="{ item }">{{ formatNumber(item.views) }}</template>
        <template #item.subs="{ item }">+{{ item.subscribersGained }} / -{{ item.subscribersLost }}</template>
        <template #item.impressionsCtr="{ item }">{{ formatPercent(item.impressionsCtr) }}</template>
        <template #item.estimatedRevenueUsd="{ item }">{{ formatUsd(item.estimatedRevenueUsd) }}</template>
      </v-data-table>
    </v-card>

    <!-- Video Leaderboard -->
    <v-card class="pa-4">
      <div class="mb-3">
        <div class="text-h6 font-weight-bold">Video Leaderboard</div>
        <div class="text-caption text-medium-emphasis">Top performing videos in the selected window</div>
      </div>
      <v-divider class="mb-2" />
      <v-skeleton-loader
        v-if="insightsStore.loading && !insightsStore.summary"
        type="table-heading, table-row@5"
      />
      <v-data-table
        v-else
        :headers="leaderboardHeaders"
        :items="leaderboardRows"
        :loading="insightsStore.loading"
        density="comfortable"
      >
        <template #item.views="{ item }">{{ formatNumber(item.views) }}</template>
        <template #item.avgViewPercentage="{ item }">{{ formatPercent(item.avgViewPercentage) }}</template>
        <template #item.impressionsCtr="{ item }">{{ formatPercent(item.impressionsCtr) }}</template>
      </v-data-table>
    </v-card>
  </div>
</template>
