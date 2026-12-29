<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { Progress } from '@ui/progress'
import { Separator } from '@ui/separator'
import { Skeleton } from '@ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ui/table'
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

const WINDOW_OPTIONS = [7, 28, 90, 365] as const
const days = ref<number>(28)

const pitchById = computed(() => new Map(workStore.channelPitches.map((p) => [p.id, p])))

const resolveVideoTitle = (videoId: string): string => {
  const match = workStore.channelVideos.find(
    (v) => v.channelId === props.channel.id && (v.id === videoId || v.youtubeVideoId === videoId),
  )
  if (!match) return 'Untitled video'
  return videoTitle(match, pitchById.value.get(match.pitchId))
}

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

const selectDays = (nextDays: number) => {
  days.value = nextDays
  void loadSummary()
}

const loadChannelMetrics = async () => {
  await insightsStore.fetchChannelMetrics(props.channel.id)
}

const ensureVideosLoaded = () => {
  const hasChannelVideos = workStore.channelVideos.some((v) => v.channelId === props.channel.id)
  if (!hasChannelVideos && !workStore.loading) {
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
  <div class="flex flex-col gap-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="text-sm text-muted-foreground">Performance metrics for {{ channel.name }}</div>
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Time window">
        <Button
          v-for="windowDays in WINDOW_OPTIONS"
          :key="windowDays"
          type="button"
          size="sm"
          :variant="days === windowDays ? 'default' : 'outline'"
          @click="selectDays(windowDays)"
        >
          {{ windowDays }}d
        </Button>
      </div>
    </div>

    <Progress v-if="insightsStore.loading || insightsStore.loadingChannelMetrics" />

    <Alert v-if="insightsStore.error" variant="destructive">
      <AlertDescription>{{ insightsStore.error }}</AlertDescription>
    </Alert>

    <!-- Daily Channel Metrics -->
    <Card class="p-4">
      <div class="mb-4">
        <div class="text-lg font-semibold">Daily Channel Metrics</div>
        <div class="text-xs text-muted-foreground">
          Daily views, watch time, subscribers, CTR, and revenue
        </div>
      </div>

      <Skeleton
        v-if="insightsStore.loadingChannelMetrics && insightsStore.channelMetrics.length === 0"
        class="h-44 w-full rounded-lg"
      />

      <div v-else class="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Views</TableHead>
              <TableHead>Watch Min</TableHead>
              <TableHead>Subs +/-</TableHead>
              <TableHead>CTR</TableHead>
              <TableHead>Revenue</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-if="insightsStore.channelMetrics.length === 0">
              <TableCell colspan="6" class="py-6 text-center text-muted-foreground">
                No daily metrics available
              </TableCell>
            </TableRow>
            <TableRow v-for="item in insightsStore.channelMetrics" :key="item.date">
              <TableCell>{{ item.date }}</TableCell>
              <TableCell>{{ formatNumber(item.views) }}</TableCell>
              <TableCell>{{ item.estimatedMinutesWatched }}</TableCell>
              <TableCell>+{{ item.subscribersGained }} / -{{ item.subscribersLost }}</TableCell>
              <TableCell>{{ formatPercent(item.impressionsCtr) }}</TableCell>
              <TableCell>{{ formatUsd(item.estimatedRevenueUsd) }}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </Card>

    <!-- Video Leaderboard -->
    <Card class="p-4">
      <div class="mb-3">
        <div class="text-lg font-semibold">Video Leaderboard</div>
        <div class="text-xs text-muted-foreground">Top performing videos in the selected window</div>
      </div>
      <Separator class="mb-4" />
      <Skeleton
        v-if="insightsStore.loading && !insightsStore.summary"
        class="h-48 w-full rounded-lg"
      />
      <div v-else class="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Video</TableHead>
              <TableHead>Views</TableHead>
              <TableHead>Avg View %</TableHead>
              <TableHead>CTR</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-if="leaderboardRows.length === 0">
              <TableCell colspan="4" class="py-6 text-center text-muted-foreground">
                No videos in this window
              </TableCell>
            </TableRow>
            <TableRow v-for="item in leaderboardRows" :key="item.videoId">
              <TableCell>{{ item.videoTitle }}</TableCell>
              <TableCell>{{ formatNumber(item.views) }}</TableCell>
              <TableCell>{{ formatPercent(item.avgViewPercentage) }}</TableCell>
              <TableCell>{{ formatPercent(item.impressionsCtr) }}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </Card>
  </div>
</template>
