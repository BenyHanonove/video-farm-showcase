<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import { ProductionStore } from '@production/composables/production.store'
import {
  ACTIVE_VIDEO_STATUSES,
  ARCHIVABLE_VIDEO_STATUSES,
  VIDEO_STATUSES,
  type IVideo,
  type VideoStatus,
} from '@production/types/IProduction.types'
import VideoArchiveButton from '@production/components/VideoArchiveButton.vue'
import VideoChatDialog from '@production/components/VideoChatDialog.vue'
import VideoReviewDialog from '@production/components/VideoReviewDialog.vue'
import { usePolling } from '@shared/composables/usePolling.composable'
import { formatDateTime, formatDuration, formatUsd } from '@shared/utils/formatters.util'

const router = useRouter()
const channelsStore = ChannelsStore()
const productionStore = ProductionStore()

const selectedChannelId = ref<string | undefined>(undefined)
const selectedStatus = ref<'all' | VideoStatus>('all')
const reviewDialog = ref(false)

const chatDialog = ref(false)
const chatVideo = ref<IVideo | null>(null)

// The API discusses a video once there is a rendered file
const canChat = (video: IVideo) => Boolean(video.package?.videoKey) && ARCHIVABLE_VIDEO_STATUSES.has(video.status)
const openChat = (video: IVideo) => {
  productionStore.selectedVideo = video
  chatVideo.value = video
  chatDialog.value = true
}

const awaitingCount = computed(
  () => productionStore.videos.filter((v) => v.status === 'awaiting_approval').length,
)
const activeCount = computed(
  () => productionStore.videos.filter((v) => ACTIVE_VIDEO_STATUSES.has(v.status)).length,
)
const publishedCount = computed(
  () => productionStore.videos.filter((v) => v.status === 'published').length,
)
const totalSpend = computed(
  () => productionStore.videos.reduce((sum, v) => sum + v.totalCostUsd, 0),
)

const load = async () => {
  await productionStore.fetchVideos({
    channelId: selectedChannelId.value,
    status: selectedStatus.value === 'all' ? undefined : selectedStatus.value,
  })
}

const poller = usePolling(async () => {
  await load()
  return productionStore.hasActiveVideos
}, 6000)

watch(
  () => productionStore.hasActiveVideos,
  (active) => {
    if (active) poller.start()
    else poller.stop()
  },
)

const channelName = (id: string) => channelsStore.get(id)?.name ?? id

const stepSummary = (video: IVideo) => {
  const entries = Object.values(video.steps)
  if (entries.length === 0) return 'Queued'
  const done = entries.filter((s) => s.status === 'done').length
  return `${done}/${entries.length} steps done`
}

const openReview = async (video: IVideo) => {
  productionStore.selectedVideo = video
  reviewDialog.value = true
  await productionStore.fetchVideo(video.id)
}

onMounted(() => {
  if (productionStore.hasActiveVideos) {
    poller.start()
  }
})
</script>

<template>
  <PageHeader title="Videos Pipeline" subtitle="Track builds, review rendered videos, and publish to YouTube">
    <template #actions>
      <v-chip v-if="poller.active.value" color="secondary" variant="tonal" prepend-icon="mdi-sync">
        Auto-refreshing active builds
      </v-chip>
    </template>
  </PageHeader>

  <v-progress-linear v-if="productionStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="productionStore.error" type="error" variant="tonal" class="mb-4">
    {{ productionStore.error }}
  </v-alert>

  <!-- 4 KPI Cards -->
  <v-row align="stretch" class="mb-4">
    <template v-if="productionStore.loading && productionStore.videos.length === 0">
      <v-col v-for="n in 4" :key="n" cols="12" sm="6" md="3">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </template>
    <template v-else>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Total Videos"
          :value="productionStore.videos.length"
          subtitle="All pipeline builds"
          :badge="`${formatUsd(totalSpend)} spend`"
          icon="mdi-movie-open-outline"
          color="primary"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Awaiting Approval"
          :value="awaitingCount"
          subtitle="Ready for review"
          :badge="awaitingCount > 0 ? 'Action needed' : 'Clear'"
          icon="mdi-check-decagram-outline"
          color="warning"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Active Builds"
          :value="activeCount"
          subtitle="Preparing & rendering"
          :badge="poller.active.value ? 'Live polling' : 'Idle'"
          icon="mdi-cog-play-outline"
          color="secondary"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Published"
          :value="publishedCount"
          subtitle="Live on YouTube"
          badge="Shipped"
          icon="mdi-youtube"
          color="success"
        />
      </v-col>
    </template>
  </v-row>

  <v-card class="pa-4">
    <div class="d-flex flex-wrap align-center ga-3 mb-4">
      <v-select
        v-model="selectedChannelId"
        :items="channelsStore.channels"
        item-title="name"
        item-value="id"
        label="Channel"
        clearable
        max-width="240"
        @update:model-value="load"
      />
      <v-chip-group v-model="selectedStatus" mandatory color="primary" @update:model-value="load">
        <v-chip value="all" variant="tonal">All</v-chip>
        <v-chip v-for="st in VIDEO_STATUSES" :key="st" :value="st" variant="tonal" class="text-capitalize">
          {{ st.replace(/_/g, ' ') }}
        </v-chip>
      </v-chip-group>
    </div>

    <v-divider class="mb-2" />

    <v-skeleton-loader
      v-if="productionStore.loading && productionStore.videos.length === 0"
      type="list-item-two-line@5"
    />

    <EmptyState
      v-else-if="productionStore.videos.length === 0"
      title="No videos in pipeline"
      subtitle="Approve a pitch to start building your next video."
      icon="mdi-movie-open-outline"
    />

    <v-list v-else lines="two">
      <template v-for="(video, idx) in productionStore.videos" :key="video.id">
        <v-list-item rounded="lg" @click="openReview(video)">
          <v-list-item-title class="font-weight-bold">
            {{ video.package?.title || video.id }}
          </v-list-item-title>

          <v-list-item-subtitle class="mt-1">
            {{ channelName(video.channelId) }} · {{ stepSummary(video) }} · {{ formatDuration(video.durationSec) }} ·
            <strong>{{ formatUsd(video.totalCostUsd) }}</strong> · {{ formatDateTime(video.createdAt) }}
          </v-list-item-subtitle>

          <template #append>
            <div class="d-flex align-center ga-3">
              <v-chip v-if="video.needsRender && video.status === 'awaiting_approval'" size="small" color="warning" variant="tonal">Needs rerender</v-chip>
              <StatusChip :status="video.status" />
              <v-btn
                v-if="video.status === 'awaiting_script_approval'"
                size="small"
                variant="tonal"
                color="warning"
                prepend-icon="mdi-script-text-outline"
                @click.stop="router.push({ name: 'video-script', params: { id: video.id } })"
              >
                Review script
              </v-btn>
              <v-btn
                v-if="canChat(video)"
                size="small"
                variant="text"
                prepend-icon="mdi-chat-outline"
                @click.stop="openChat(video)"
              >
                Chat
              </v-btn>
              <VideoArchiveButton :video="video" />
              <v-btn size="small" variant="text" color="primary" append-icon="mdi-arrow-right" @click.stop="openReview(video)">
                Inspect
              </v-btn>
            </div>
          </template>
        </v-list-item>
        <v-divider v-if="idx < productionStore.videos.length - 1" />
      </template>
    </v-list>

    <div v-if="productionStore.nextCursor" class="d-flex justify-center mt-4">
      <v-btn variant="outlined" :loading="productionStore.loading" @click="productionStore.fetchVideos(undefined, true)">
        Load More
      </v-btn>
    </div>
  </v-card>

  <VideoReviewDialog v-model="reviewDialog" :video="productionStore.selectedVideo" />
  <VideoChatDialog v-model="chatDialog" :video="chatVideo" />
</template>
