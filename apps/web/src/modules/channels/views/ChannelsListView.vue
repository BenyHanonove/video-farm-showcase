<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Search, X } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { Input } from '@ui/input'
import { Progress } from '@ui/progress'
import { Separator } from '@ui/separator'
import { Skeleton } from '@ui/skeleton'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import type { ChannelStatus, IChannel } from '@channels/types/IChannel.types'
import { InsightsStore } from '@insights/composables/insights.store'
import { ProductionStore } from '@production/composables/production.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'

type FilterValue = 'all' | ChannelStatus | 'archived'
const VALID_FILTERS: readonly FilterValue[] = ['all', 'active', 'draft', 'paused', 'archived']

const route = useRoute()
const router = useRouter()
const channelsStore = ChannelsStore()
const insightsStore = InsightsStore()
const productionStore = ProductionStore()
const snackbar = SnackbarStore()

const createDialog = ref(false)

const statusFilter = computed<FilterValue>({
  get() {
    const raw = typeof route.query.filter === 'string' ? route.query.filter : ''
    return VALID_FILTERS.includes(raw as FilterValue) ? (raw as FilterValue) : 'all'
  },
  set(filter) {
    const query = { ...route.query }
    if (filter === 'all') delete query.filter
    else query.filter = filter
    void router.replace({ name: 'channels-list', query })
  },
})

const activeCount = computed(() => channelsStore.channels.filter((c) => c.status === 'active').length)
const draftCount = computed(() => channelsStore.channels.filter((c) => c.status === 'draft').length)

const filterOptions = computed<{ value: FilterValue; label: string }[]>(() => [
  { value: 'all', label: `All (${channelsStore.channels.length})` },
  { value: 'active', label: `Active (${activeCount.value})` },
  { value: 'draft', label: `Draft (${draftCount.value})` },
  { value: 'paused', label: 'Paused' },
  { value: 'archived', label: 'Archived' },
])

const visibleChannels = computed(() => {
  const base = channelsStore.filteredChannels
  if (statusFilter.value === 'all' || statusFilter.value === 'archived') return base
  return base.filter((c) => c.status === statusFilter.value)
})

const visibleArchivedChannels = computed(() => {
  const q = channelsStore.searchQuery.trim().toLowerCase()
  if (!q) return channelsStore.archivedChannels
  return channelsStore.archivedChannels.filter(
    (c) => c.name.toLowerCase().includes(q) || c.nicheSeed.toLowerCase().includes(q),
  )
})

const videosCountFor = (channelId: string) =>
  productionStore.videos.filter((v) => v.channelId === channelId).length

const openChannel = (id: string) => {
  void router.push({ name: 'channel-detail', params: { id } })
}

const handleUnarchive = async (channel: IChannel) => {
  const ok = await channelsStore.setChannelStatus(channel.id, 'unarchive', channel.timestamp)
  if (ok) {
    snackbar.success(`Channel "${channel.name}" unarchived`)
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
    await channelsStore.fetchArchivedChannels()
  }
}

watch(
  statusFilter,
  (filter) => {
    if (filter === 'archived') {
      void channelsStore.fetchArchivedChannels()
    }
  },
  { immediate: true },
)

onMounted(() => {
  if (channelsStore.channels.length === 0 && !channelsStore.loading) {
    void channelsStore.fetchChannels()
  }
  if (!insightsStore.youtubeLinksLoaded) {
    void insightsStore.fetchYoutubeLinks()
  }
})
</script>

<template>
  <PageHeader title="Channels" subtitle="Manage your YouTube channels, bibles, and model overrides">
    <template #actions>
      <Button type="button" @click="createDialog = true">
        <Plus class="size-4" />
        New Channel
      </Button>
    </template>
  </PageHeader>

  <Progress v-if="channelsStore.loading" class="mb-4" />

  <Alert v-if="channelsStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ channelsStore.error }}</AlertDescription>
  </Alert>

  <Card class="p-4">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div class="relative min-w-[220px] flex-1">
        <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          v-model="channelsStore.searchQuery"
          placeholder="Search channels by name or niche"
          aria-label="Search channels by name or niche"
          class="pr-8 pl-9"
        />
        <button
          v-if="channelsStore.searchQuery"
          type="button"
          aria-label="Clear search"
          class="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
          @click="channelsStore.searchQuery = ''"
        >
          <X class="size-4" />
        </button>
      </div>

      <div
        class="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1"
        role="group"
        aria-label="Filter channels by status"
      >
        <button
          v-for="opt in filterOptions"
          :key="opt.value"
          type="button"
          :aria-pressed="statusFilter === opt.value"
          :class="[
            'cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors',
            statusFilter === opt.value
              ? 'bg-card text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground',
          ]"
          @click="statusFilter = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <template v-if="statusFilter === 'archived'">
      <EmptyState
        v-if="!channelsStore.loading && visibleArchivedChannels.length === 0"
        title="No archived channels"
        icon="archive"
      />

      <div v-else class="divide-y rounded-lg border">
        <RouterLink
          v-for="channel in visibleArchivedChannels"
          :key="channel.id"
          :to="{ name: 'channel-detail', params: { id: channel.id } }"
          class="flex items-center justify-between gap-3 p-3 no-underline transition-colors hover:bg-muted/50"
        >
          <div class="min-w-0">
            <div class="truncate text-sm font-medium text-foreground">{{ channel.name }}</div>
            <div class="truncate text-xs text-muted-foreground">{{ channel.nicheSeed }}</div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            @click.prevent.stop="handleUnarchive(channel)"
          >
            Unarchive
          </Button>
        </RouterLink>
      </div>
    </template>

    <template v-else>
      <div
        v-if="channelsStore.loading && channelsStore.channels.length === 0"
        class="grid grid-cols-1 gap-4 md:grid-cols-3"
      >
        <Skeleton v-for="n in 3" :key="n" class="h-44 rounded-xl" />
      </div>

      <EmptyState
        v-else-if="visibleChannels.length === 0"
        title="No channels found"
        subtitle="Create your first channel to generate a channel bible and start producing videos."
        icon="tv"
      >
        <Button type="button" @click="createDialog = true">
          <Plus class="size-4" />
          Create Channel
        </Button>
      </EmptyState>

      <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card
          v-for="channel in visibleChannels"
          :key="channel.id"
          class="flex h-full cursor-pointer flex-col justify-between bg-surface-subtle p-4 shadow-none transition-colors hover:border-primary"
          @click="openChannel(channel.id)"
        >
          <div>
            <div class="mb-2 flex items-start justify-between gap-2">
              <div class="text-base font-bold">{{ channel.name }}</div>
              <StatusChip :status="channel.status" />
            </div>
            <p class="mb-4 text-sm text-muted-foreground">{{ channel.nicheSeed }}</p>
          </div>

          <div>
            <Separator class="mb-3" />
            <div class="mb-3 flex flex-wrap gap-2">
              <Badge
                :variant="channel.bibleStatus === 'approved' ? 'success' : 'default'"
                class="capitalize"
              >
                Bible: {{ channel.bibleStatus }}
              </Badge>
              <Badge :variant="insightsStore.isChannelLinked(channel.id) ? 'success' : 'muted'">
                {{ insightsStore.isChannelLinked(channel.id) ? 'YouTube Linked' : 'Not Linked' }}
              </Badge>
            </div>
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">
                {{ videosCountFor(channel.id) }} videos · {{ channel.language }}
              </span>
              <span class="font-medium text-primary">Open →</span>
            </div>
          </div>
        </Card>
      </div>
    </template>
  </Card>

  <CreateChannelDialog v-model="createDialog" @created="openChannel" />
</template>
