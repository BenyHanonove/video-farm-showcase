<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { ProductionStore } from '@production/composables/production.store'
import { InsightsStore } from '@insights/composables/insights.store'
import { useAppInitialization } from '@shared/composables/app-init.service'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import GeneratePitchesDialog from '@pitches/components/GeneratePitchesDialog.vue'
import { ACTIVE_VIDEO_STATUSES } from '@production/types/IProduction.types'
import { formatDuration, formatNumber, formatUsd } from '@shared/utils/formatters.util'

const router = useRouter()
const channelsStore = ChannelsStore()
const pitchesStore = PitchesStore()
const productionStore = ProductionStore()
const insightsStore = InsightsStore()
const appInit = useAppInitialization()

const createChannelDialog = ref(false)
const generatePitchesDialog = ref(false)

const isLoading = computed(
  () =>
    appInit.initializing.value ||
    channelsStore.loading ||
    pitchesStore.loading ||
    productionStore.loading ||
    productionStore.loadingCosts ||
    productionStore.loadingFleet ||
    insightsStore.loading,
)

const initialLoading = computed(() => !appInit.initialized.value && isLoading.value)

const pendingPitchesCount = computed(
  () => pitchesStore.pitches.filter((p) => p.status === 'pending_review').length,
)

const activeVideosCount = computed(
  () => productionStore.videos.filter((v) => ACTIVE_VIDEO_STATUSES.has(v.status)).length,
)

const awaitingApprovalCount = computed(
  () => productionStore.videos.filter((v) => v.status === 'awaiting_approval').length,
)

const publishedVideosCount = computed(
  () => productionStore.videos.filter((v) => v.status === 'published').length,
)

const linkedChannelsCount = computed(
  () => channelsStore.channels.filter((c) => c.youtubeLinked).length,
)

const activeChannelsCount = computed(
  () => channelsStore.channels.filter((c) => c.status === 'active').length,
)

const avgCostPerVideo = computed(() => {
  const count = productionStore.videos.length
  const total = productionStore.costs?.totalUsd ?? 0
  if (count === 0) return '$0.00'
  return formatUsd(total / count)
})

const pipelineStages = computed(() => {
  const items = [
    { label: 'Pitches Pending', count: pendingPitchesCount.value, color: 'warning' },
    { label: 'Building / Rendering', count: activeVideosCount.value, color: 'secondary' },
    { label: 'Awaiting Approval', count: awaitingApprovalCount.value, color: 'primary' },
    { label: 'Published', count: publishedVideosCount.value, color: 'success' },
  ]
  const total = items.reduce((sum, s) => sum + s.count, 0)
  return {
    total,
    items: items.map((s) => ({
      ...s,
      pct: total > 0 ? Math.round((s.count / total) * 100) : 0,
    })),
  }
})

const needsAttention = computed(
  () => pendingPitchesCount.value > 0 || awaitingApprovalCount.value > 0 || activeVideosCount.value > 0,
)

const channelName = (id: string) => channelsStore.get(id)?.name ?? id

const videosCountForChannel = (channelId: string) =>
  productionStore.videos.filter((v) => v.channelId === channelId).length

const openChannel = (id: string) => {
  void router.push({ name: 'channel-detail', params: { id } })
}
</script>

<template>
  <PageHeader title="Dashboard" subtitle="Overview across channels, pitches, production, and YouTube insights">
    <template #actions>
      <v-btn variant="outlined" prepend-icon="mdi-plus" @click="createChannelDialog = true">
        New Channel
      </v-btn>
      <v-btn color="primary" prepend-icon="mdi-auto-fix" @click="generatePitchesDialog = true">
        Generate Pitches
      </v-btn>
    </template>
  </PageHeader>

  <v-progress-linear v-if="isLoading" indeterminate color="primary" class="mb-4" />

  <!-- Actionable Attention Strip -->
  <v-card v-if="!initialLoading && needsAttention" variant="tonal" color="warning" class="pa-3 mb-6">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3">
      <div class="d-flex flex-wrap align-center ga-2 text-body-2">
        <v-chip color="warning" size="small" variant="flat" class="font-weight-bold">Needs Attention</v-chip>
        <span>
          <strong>{{ awaitingApprovalCount }}</strong> videos awaiting approval ·
          <strong>{{ pendingPitchesCount }}</strong> pitches pending review ·
          <strong>{{ activeVideosCount }}</strong> builds active
        </span>
      </div>
      <div class="d-flex ga-2">
        <v-btn size="small" variant="outlined" @click="router.push('/dashboard/pitches')">
          Review Pitches
        </v-btn>
        <v-btn size="small" color="primary" @click="router.push('/dashboard/videos')">
          Review Videos
        </v-btn>
      </div>
    </div>
  </v-card>

  <!-- 4 Clickable KPI Cards -->
  <v-row dense class="mb-6">
    <template v-if="initialLoading">
      <v-col v-for="n in 4" :key="n" cols="12" sm="6" md="3">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </template>
    <template v-else>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Channels"
          :value="channelsStore.channels.length"
          :subtitle="`${activeChannelsCount} active`"
          :badge="`${linkedChannelsCount} YouTube linked`"
          icon="mdi-television-classic"
          color="primary"
          to="/dashboard/channels"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Pending Pitches"
          :value="pendingPitchesCount"
          subtitle="Waiting for review"
          :badge="pendingPitchesCount > 0 ? 'Action needed' : 'All clear'"
          icon="mdi-lightbulb-outline"
          color="warning"
          to="/dashboard/pitches"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Videos to Approve"
          :value="awaitingApprovalCount"
          :subtitle="`Queue depth: ${productionStore.renderFleet?.queueDepth ?? 0}`"
          :badge="`${activeVideosCount} active`"
          icon="mdi-movie-open-outline"
          color="secondary"
          to="/dashboard/videos"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Production Spend"
          :value="formatUsd(productionStore.costs?.totalUsd)"
          :subtitle="`28d Views: ${formatNumber(insightsStore.totalViews)}`"
          :badge="`${avgCostPerVideo} avg`"
          icon="mdi-currency-usd"
          color="success"
          to="/dashboard/operations"
        />
      </v-col>
    </template>
  </v-row>

  <!-- Visual Pipeline Breakdown -->
  <v-card v-if="!initialLoading" class="pa-4 mb-6">
    <div class="d-flex flex-wrap align-center justify-space-between ga-2 mb-3">
      <span class="text-subtitle-1 font-weight-bold">Production Pipeline</span>
      <span class="text-caption text-medium-emphasis">{{ pipelineStages.total }} tracked items across 4 stages</span>
    </div>
    <v-row dense>
      <v-col v-for="stage in pipelineStages.items" :key="stage.label" cols="12" sm="6" md="3">
        <div class="d-flex align-center justify-space-between text-caption mb-1">
          <span class="text-medium-emphasis">{{ stage.label }}</span>
          <span class="font-weight-bold">{{ stage.count }}</span>
        </div>
        <v-progress-linear :model-value="stage.pct" :color="stage.color" height="8" rounded />
      </v-col>
    </v-row>
  </v-card>

  <!-- Empty Onboarding State -->
  <EmptyState
    v-if="!initialLoading && channelsStore.channels.length === 0 && productionStore.videos.length === 0 && pitchesStore.pitches.length === 0"
    title="Start your first Video Farm channel"
    subtitle="Create a channel, approve its AI-generated bible, and generate your first batch of video pitches."
    icon="mdi-television-classic"
  >
    <v-btn color="primary" prepend-icon="mdi-plus" @click="createChannelDialog = true">
      Create Channel
    </v-btn>
  </EmptyState>

  <!-- Asymmetric 8 / 4 Workspace Grid (aligned rows with matching heights & gaps) -->
  <template v-else>
    <v-row align="stretch">
      <v-col cols="12" lg="8">
        <v-card class="pa-4 d-flex flex-column" height="100%">
          <div class="d-flex align-center justify-space-between mb-2">
            <div>
              <div class="text-h6 font-weight-bold">Recent Videos</div>
              <div class="text-caption text-medium-emphasis">Latest renders and approval queue</div>
            </div>
            <v-btn variant="text" size="small" color="primary" append-icon="mdi-arrow-right" @click="router.push('/dashboard/videos')">
              View All
            </v-btn>
          </div>
          <v-divider class="mb-2" />
          <v-skeleton-loader v-if="initialLoading" type="list-item-two-line@4" />
          <v-list v-else density="comfortable" lines="two" class="flex-grow-1">
            <v-list-item
              v-for="video in productionStore.videos.slice(0, 5)"
              :key="video.id"
              :title="video.package?.title || video.id"
              :subtitle="`${channelName(video.channelId)} · ${formatDuration(video.durationSec)} · ${formatUsd(video.totalCostUsd)}`"
              rounded="lg"
              @click="router.push('/dashboard/videos')"
            >
              <template #append>
                <StatusChip :status="video.status" />
              </template>
            </v-list-item>
            <v-list-item v-if="productionStore.videos.length === 0" title="No videos yet" />
          </v-list>
        </v-card>
      </v-col>

      <v-col cols="12" lg="4">
        <v-card class="pa-4 d-flex flex-column justify-space-between" height="100%">
          <div>
            <div class="d-flex align-center justify-space-between mb-3">
              <span class="text-h6 font-weight-bold">Render Fleet</span>
              <v-chip
                :color="(productionStore.renderFleet?.jobs.running ?? 0) > 0 ? 'secondary' : 'success'"
                size="small"
                variant="tonal"
              >
                {{ (productionStore.renderFleet?.jobs.running ?? 0) > 0 ? 'Busy' : 'Idle' }}
              </v-chip>
            </div>

            <v-skeleton-loader v-if="initialLoading" type="article" />
            <template v-else>
              <v-row dense class="text-center mb-3">
                <v-col cols="4">
                  <v-sheet color="background" rounded="lg" class="pa-3">
                    <div class="text-h6 font-weight-bold">{{ productionStore.renderFleet?.queueDepth ?? 0 }}</div>
                    <div class="text-caption text-medium-emphasis">Queue</div>
                  </v-sheet>
                </v-col>
                <v-col cols="4">
                  <v-sheet color="background" rounded="lg" class="pa-3">
                    <div class="text-h6 font-weight-bold">{{ productionStore.renderFleet?.jobs.running ?? 0 }}</div>
                    <div class="text-caption text-medium-emphasis">Running</div>
                  </v-sheet>
                </v-col>
                <v-col cols="4">
                  <v-sheet color="background" rounded="lg" class="pa-3">
                    <div class="text-h6 font-weight-bold">{{ productionStore.renderFleet?.jobs.queued ?? 0 }}</div>
                    <div class="text-caption text-medium-emphasis">Waiting</div>
                  </v-sheet>
                </v-col>
              </v-row>
            </template>
          </div>

          <div v-if="!initialLoading">
            <v-divider class="my-3" />
            <div class="d-flex align-center justify-space-between text-body-2 mb-3">
              <span class="text-medium-emphasis">Avg cost / video</span>
              <span class="font-weight-bold">{{ avgCostPerVideo }}</span>
            </div>

            <v-btn variant="outlined" block append-icon="mdi-arrow-right" @click="router.push('/dashboard/operations')">
              Open Operations
            </v-btn>
          </div>
        </v-card>
      </v-col>
    </v-row>

    <v-row align="stretch">
      <v-col cols="12" lg="8">
        <v-card class="pa-4 d-flex flex-column" height="100%">
          <div class="d-flex align-center justify-space-between mb-2">
            <div>
              <div class="text-h6 font-weight-bold">Recent Pitches</div>
              <div class="text-caption text-medium-emphasis">Concepts ready for review or revision</div>
            </div>
            <v-btn variant="text" size="small" color="primary" append-icon="mdi-arrow-right" @click="router.push('/dashboard/pitches')">
              View All
            </v-btn>
          </div>
          <v-divider class="mb-2" />
          <v-skeleton-loader v-if="initialLoading" type="list-item-two-line@4" />
          <v-list v-else density="comfortable" lines="two" class="flex-grow-1">
            <v-list-item
              v-for="pitch in pitchesStore.pitches.slice(0, 5)"
              :key="pitch.id"
              :title="pitch.title || 'Generating...'"
              :subtitle="pitch.brief?.hook || `${channelName(pitch.channelId)} · Rev ${pitch.revision}`"
              rounded="lg"
              @click="router.push('/dashboard/pitches')"
            >
              <template #append>
                <div class="d-flex align-center ga-2">
                  <v-chip size="x-small" variant="outlined">Rev {{ pitch.revision }}</v-chip>
                  <StatusChip :status="pitch.status" />
                </div>
              </template>
            </v-list-item>
            <v-list-item v-if="pitchesStore.pitches.length === 0" title="No pitches yet" />
          </v-list>
        </v-card>
      </v-col>

      <v-col cols="12" lg="4">
        <v-card class="pa-4 d-flex flex-column" height="100%">
          <div class="d-flex align-center justify-space-between mb-3">
            <span class="text-h6 font-weight-bold">Channels</span>
            <v-btn variant="text" size="small" color="primary" @click="router.push('/dashboard/channels')">
              Manage
            </v-btn>
          </div>

          <v-skeleton-loader v-if="initialLoading" type="list-item-two-line@3" />
          <div v-else class="d-flex flex-column ga-2 flex-grow-1">
            <v-sheet
              v-for="channel in channelsStore.channels.slice(0, 5)"
              :key="channel.id"
              color="background"
              rounded="lg"
              class="pa-3"
            >
              <div class="d-flex align-center justify-space-between ga-2">
                <v-btn
                  variant="text"
                  size="small"
                  class="pa-0 text-none font-weight-bold"
                  @click="openChannel(channel.id)"
                >
                  {{ channel.name }}
                </v-btn>
                <StatusChip :status="channel.bibleStatus" />
              </div>
              <div class="d-flex align-center justify-space-between text-caption text-medium-emphasis mt-1">
                <span>{{ videosCountForChannel(channel.id) }} videos</span>
                <span>{{ channel.youtubeLinked ? 'YouTube linked' : 'Not linked' }}</span>
              </div>
            </v-sheet>
            <div v-if="channelsStore.channels.length === 0" class="text-body-2 text-medium-emphasis text-center py-2">
              No channels yet
            </div>
          </div>
        </v-card>
      </v-col>
    </v-row>
  </template>

  <CreateChannelDialog v-model="createChannelDialog" @created="openChannel" />
  <GeneratePitchesDialog v-model="generatePitchesDialog" />
</template>
