<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Settings, TrendingUp, Video, Wand2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Progress } from '@ui/progress'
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
const VALID_TABS = new Set<ChannelTab>(['videos', 'setup', 'analytics'])

const route = useRoute()
const router = useRouter()
const channelsStore = ChannelsStore()
const workStore = WorkStore()

const generateDialog = ref(false)
const createDialog = ref(false)

const channelId = computed(() => String(route.params.id ?? ''))
const channel = computed(() =>
  channelsStore.selectedChannel?.id === channelId.value ? channelsStore.selectedChannel : null,
)
const loaded = ref(false)
let loadRequestId = 0

const activeTab = computed<ChannelTab>(() => {
  const raw = typeof route.query.tab === 'string' ? route.query.tab : ''
  return VALID_TABS.has(raw as ChannelTab) ? (raw as ChannelTab) : 'videos'
})

const setActiveTab = (value: string | number) => {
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
  const id = channelId.value
  if (!id) return false
  const updated = await channelsStore.fetchChannel(id)
  if (id !== channelId.value) return false
  return updated?.bibleStatus === 'generating'
}, 4000)

const loadChannel = async () => {
  const id = channelId.value
  const reqId = ++loadRequestId
  poller.stop()
  loaded.value = false
  if (!id) {
    loaded.value = true
    return
  }
  const fetched = await channelsStore.fetchChannel(id)
  if (reqId !== loadRequestId) return
  await channelsStore.fetchChannelModels(id)
  if (reqId !== loadRequestId) return
  loaded.value = true
  if (fetched?.bibleStatus === 'generating') {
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

watch(channelId, loadChannel, { immediate: true })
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

  <Progress
    v-if="channelsStore.loadingDetail || channelsStore.loadingModels"
    class="mb-4"
  />

  <Alert v-if="channelsStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ channelsStore.error }}</AlertDescription>
  </Alert>

  <template v-if="channelsStore.loadingDetail && !channel">
    <div class="flex flex-col gap-3">
      <Skeleton class="h-10 w-64 rounded-lg" />
      <Skeleton class="h-44 w-full rounded-xl" />
    </div>
  </template>

  <v-card v-else-if="loaded && !channel" variant="outlined" class="pa-6 text-center">
    <div class="text-h6 font-weight-bold mb-2">Not found</div>
    <div class="text-body-2 text-medium-emphasis mb-4">This channel could not be found.</div>
    <v-btn variant="outlined" :to="{ name: 'channels-list' }">Back to channels</v-btn>
  </v-card>

  <template v-else-if="channel">
    <Tabs :model-value="activeTab" @update:model-value="setActiveTab">
      <TabsList class="mb-4 h-auto flex-wrap">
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
