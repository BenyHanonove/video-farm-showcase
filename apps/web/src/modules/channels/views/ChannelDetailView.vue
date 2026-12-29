<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Settings, TrendingUp, Video, Wand2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/select'
import { Skeleton } from '@ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@ui/tabs'
import ChannelSetupTab from '@channels/components/ChannelSetupTab.vue'
import ChannelWorkTab from '@channels/components/ChannelWorkTab.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import ChannelAnalyticsTab from '@insights/components/ChannelAnalyticsTab.vue'
import GeneratePitchesDialog from '@pitches/components/GeneratePitchesDialog.vue'
import PitchCreateDialog from '@pitches/components/PitchCreateDialog.vue'
import { usePolling } from '@shared/composables/usePolling.composable'

type ChannelTab = 'videos' | 'setup' | 'analytics'
const CHANNEL_TABS: readonly { value: ChannelTab; label: string }[] = [
  { value: 'videos', label: 'Videos' },
  { value: 'setup', label: 'Setup' },
  { value: 'analytics', label: 'Analytics' },
]
const VALID_TABS = new Set<ChannelTab>(CHANNEL_TABS.map((t) => t.value))

const route = useRoute()
const router = useRouter()
const channelsStore = ChannelsStore()
const workStore = WorkStore()

const generateDialog = ref(false)
const createDialog = ref(false)

const channelId = computed(() => String(route.params.id ?? ''))
const channel = computed(() => channelsStore.selectedChannel)

const activeTab = computed<ChannelTab>(() => {
  const raw = typeof route.query.tab === 'string' ? route.query.tab : ''
  return VALID_TABS.has(raw as ChannelTab) ? (raw as ChannelTab) : 'videos'
})

const setActiveTab = (value: unknown) => {
  if (typeof value !== 'string' || !VALID_TABS.has(value as ChannelTab)) return
  const next = value as ChannelTab
  router.replace({
    query: {
      ...route.query,
      tab: next === 'videos' ? undefined : next,
      ...(next !== 'videos' ? { stage: undefined } : {}),
    },
  })
}

const poller = usePolling(async () => {
  const updated = await channelsStore.fetchChannel(channelId.value)
  return updated?.bibleStatus === 'generating'
}, 4000)

const loadChannel = async () => {
  if (!channelId.value) return
  const loaded = await channelsStore.fetchChannel(channelId.value)
  await channelsStore.fetchChannelModels(channelId.value)
  if (loaded?.bibleStatus === 'generating') {
    poller.start()
  }
}

const onPitchCreated = (pitchId: string) => {
  router.push({
    name: 'idea',
    params: { id: channelId.value, pitchId },
    query: { edit: '1' },
  })
}

const onIdeasGenerated = () => {
  workStore.loadChannel(channelId.value)
}

watch(
  () => channel.value?.bibleStatus,
  (status) => {
    if (status === 'generating') poller.start()
    else poller.stop()
  },
)

onMounted(loadChannel)
</script>

<template>
  <PageHeader
    :title="channel?.name ?? 'Channel Detail'"
    :subtitle="channel?.nicheSeed"
  >
    <template #actions>
      <Button
        v-if="channel && channel.bibleStatus === 'approved'"
        type="button"
        @click="generateDialog = true"
      >
        <Wand2 class="size-4" />
        New ideas
      </Button>
      <Button
        v-if="channel"
        type="button"
        variant="outline"
        @click="createDialog = true"
      >
        <Plus class="size-4" />
        Write my own
      </Button>
    </template>
  </PageHeader>

  <Alert v-if="channelsStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ channelsStore.error }}</AlertDescription>
  </Alert>

  <template v-if="channelsStore.loadingDetail && !channel">
    <div class="space-y-4">
      <div class="flex gap-2">
        <Skeleton class="h-9 w-24 rounded-md" />
        <Skeleton class="h-9 w-24 rounded-md" />
        <Skeleton class="h-9 w-24 rounded-md" />
      </div>
      <div class="rounded-lg border bg-card p-4 space-y-3">
        <div v-for="n in 4" :key="n" class="flex items-center gap-3">
          <Skeleton class="h-4 flex-1" />
          <Skeleton class="h-6 w-20 rounded-md" />
        </div>
      </div>
    </div>
  </template>

  <template v-else-if="channel">
    <div class="@container">
      <div class="mb-4 @sm:hidden">
        <Select :model-value="activeTab" @update:model-value="setActiveTab">
          <SelectTrigger class="w-full" aria-label="Channel section">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="tab in CHANNEL_TABS" :key="tab.value" :value="tab.value">
              {{ tab.label }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Tabs :model-value="activeTab" @update:model-value="setActiveTab">
        <TabsList class="mb-4 hidden @sm:inline-flex">
          <TabsTrigger value="videos" class="gap-1.5">
            <Video class="size-4" />
            Videos
          </TabsTrigger>
          <TabsTrigger value="setup" class="gap-1.5">
            <Settings class="size-4" />
            Setup
          </TabsTrigger>
          <TabsTrigger value="analytics" class="gap-1.5">
            <TrendingUp class="size-4" />
            Analytics
          </TabsTrigger>
        </TabsList>

        <TabsContent value="videos">
          <ChannelWorkTab :channel="channel" />
        </TabsContent>
        <TabsContent value="setup">
          <ChannelSetupTab :channel="channel" />
        </TabsContent>
        <TabsContent value="analytics">
          <ChannelAnalyticsTab :channel="channel" />
        </TabsContent>
      </Tabs>
    </div>

    <GeneratePitchesDialog
      v-model="generateDialog"
      :default-channel-id="channel.id"
      @generated="onIdeasGenerated"
    />
    <PitchCreateDialog
      v-model="createDialog"
      :default-channel-id="channel.id"
      @created="onPitchCreated"
    />
  </template>
</template>
