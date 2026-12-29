<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import { ProductionStore } from '@production/composables/production.store'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import type { ChannelStatus } from '@channels/types/IChannel.types'

const router = useRouter()
const channelsStore = ChannelsStore()
const productionStore = ProductionStore()

const createDialog = ref(false)
const statusFilter = ref<'all' | ChannelStatus>('all')

const activeCount = computed(() => channelsStore.channels.filter((c) => c.status === 'active').length)
const draftCount = computed(() => channelsStore.channels.filter((c) => c.status === 'draft').length)
const approvedBiblesCount = computed(
  () => channelsStore.channels.filter((c) => c.bibleStatus === 'approved').length,
)
const youtubeLinkedCount = computed(
  () => channelsStore.channels.filter((c) => c.youtubeLinked).length,
)

const visibleChannels = computed(() => {
  const base = channelsStore.filteredChannels
  if (statusFilter.value === 'all') return base
  return base.filter((c) => c.status === statusFilter.value)
})

const videosCountFor = (channelId: string) =>
  productionStore.videos.filter((v) => v.channelId === channelId).length

const openChannel = (id: string) => {
  void router.push({ name: 'channel-detail', params: { id } })
}

onMounted(() => {
  if (channelsStore.channels.length === 0 && !channelsStore.loading) {
    void channelsStore.fetchChannels()
  }
})
</script>

<template>
  <PageHeader title="Channels" subtitle="Manage your YouTube channels, bibles, and model overrides">
    <template #actions>
      <v-btn color="primary" prepend-icon="mdi-plus" @click="createDialog = true">
        New Channel
      </v-btn>
    </template>
  </PageHeader>

  <v-progress-linear v-if="channelsStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="channelsStore.error" type="error" variant="tonal" class="mb-4">
    {{ channelsStore.error }}
  </v-alert>

  <!-- 4 KPI Cards -->
  <v-row align="stretch" class="mb-4">
    <template v-if="channelsStore.loading && channelsStore.channels.length === 0">
      <v-col v-for="n in 4" :key="n" cols="12" sm="6" md="3">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </template>
    <template v-else>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Total Channels"
          :value="channelsStore.channels.length"
          :subtitle="`${activeCount} active · ${draftCount} draft`"
          badge="All"
          icon="mdi-television-classic"
          color="primary"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Bibles Approved"
          :value="approvedBiblesCount"
          :subtitle="`${channelsStore.channels.length - approvedBiblesCount} pending`"
          badge="Ready"
          icon="mdi-book-check-outline"
          color="success"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="YouTube Linked"
          :value="youtubeLinkedCount"
          :subtitle="`${channelsStore.channels.length - youtubeLinkedCount} not linked`"
          badge="OAuth"
          icon="mdi-youtube"
          color="secondary"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Total Videos"
          :value="productionStore.videos.length"
          subtitle="Across all channels"
          badge="Pipeline"
          icon="mdi-movie-open-outline"
          color="warning"
        />
      </v-col>
    </template>
  </v-row>

  <v-card class="pa-4">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
      <v-text-field
        v-model="channelsStore.searchQuery"
        label="Search channels by name or niche"
        prepend-inner-icon="mdi-magnify"
        clearable
        class="flex-grow-1"
      />
      <v-chip-group v-model="statusFilter" mandatory color="primary">
        <v-chip value="all" variant="tonal">All ({{ channelsStore.channels.length }})</v-chip>
        <v-chip value="active" variant="tonal">Active ({{ activeCount }})</v-chip>
        <v-chip value="draft" variant="tonal">Draft ({{ draftCount }})</v-chip>
        <v-chip value="paused" variant="tonal">Paused</v-chip>
      </v-chip-group>
    </div>

    <v-row v-if="channelsStore.loading && channelsStore.channels.length === 0">
      <v-col v-for="n in 3" :key="n" cols="12" md="4">
        <v-skeleton-loader type="card" class="rounded-lg" />
      </v-col>
    </v-row>

    <EmptyState
      v-else-if="visibleChannels.length === 0"
      title="No channels found"
      subtitle="Create your first channel to generate a channel bible and start producing videos."
      icon="mdi-television-classic"
    >
      <v-btn color="primary" prepend-icon="mdi-plus" @click="createDialog = true">
        Create Channel
      </v-btn>
    </EmptyState>

    <v-row v-else align="stretch">
      <v-col v-for="channel in visibleChannels" :key="channel.id" cols="12" md="4">
        <v-card
          color="surface-subtle"
          variant="flat"
          border
          hover
          height="100%"
          class="pa-4 d-flex flex-column justify-space-between"
          @click="openChannel(channel.id)"
        >
          <div>
            <div class="d-flex align-start justify-space-between ga-2 mb-2">
              <div class="text-subtitle-1 font-weight-bold">{{ channel.name }}</div>
              <StatusChip :status="channel.status" />
            </div>
            <p class="text-body-2 text-medium-emphasis mb-4">{{ channel.nicheSeed }}</p>
          </div>

          <div>
            <v-divider class="mb-3" />
            <div class="d-flex flex-wrap ga-2 mb-3">
              <v-chip
                size="small"
                variant="tonal"
                :color="channel.bibleStatus === 'approved' ? 'success' : 'primary'"
                class="text-capitalize"
              >
                Bible: {{ channel.bibleStatus }}
              </v-chip>
              <v-chip
                size="small"
                variant="tonal"
                :color="channel.youtubeLinked ? 'success' : 'default'"
              >
                {{ channel.youtubeLinked ? 'YouTube Linked' : 'Not Linked' }}
              </v-chip>
            </div>
            <div class="d-flex align-center justify-space-between text-caption">
              <span class="text-medium-emphasis">{{ videosCountFor(channel.id) }} videos · {{ channel.language }}</span>
              <span class="text-primary font-weight-medium">Open →</span>
            </div>
          </div>
        </v-card>
      </v-col>
    </v-row>
  </v-card>

  <CreateChannelDialog v-model="createDialog" @created="openChannel" />
</template>
