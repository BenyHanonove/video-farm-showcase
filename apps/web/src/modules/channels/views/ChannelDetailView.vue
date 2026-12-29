<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import ChannelSetupTab from '@channels/components/ChannelSetupTab.vue'
import ChannelWorkTab from '@channels/components/ChannelWorkTab.vue'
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

const activeTab = computed<ChannelTab>({
  get: () => {
    const raw = typeof route.query.tab === 'string' ? route.query.tab : ''
    return VALID_TABS.has(raw as ChannelTab) ? (raw as ChannelTab) : 'videos'
  },
  set: (next) => {
    router.replace({
      query: {
        ...route.query,
        tab: next === 'videos' ? undefined : next,
        ...(next !== 'videos' ? { stage: undefined } : {}),
      },
    })
  },
})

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
      <v-btn
        v-if="channel && channel.bibleStatus === 'approved'"
        color="primary"
        prepend-icon="mdi-auto-fix"
        @click="generateDialog = true"
      >
        New ideas
      </v-btn>
      <v-btn
        v-if="channel"
        variant="outlined"
        prepend-icon="mdi-plus"
        @click="createDialog = true"
      >
        Write my own
      </v-btn>
    </template>
  </PageHeader>

  <v-progress-linear
    v-if="channelsStore.loadingDetail || channelsStore.loadingModels"
    indeterminate
    color="primary"
    class="mb-4"
  />

  <v-alert v-if="channelsStore.error" type="error" variant="tonal" class="mb-4">
    {{ channelsStore.error }}
  </v-alert>

  <template v-if="channelsStore.loadingDetail && !channel">
    <v-skeleton-loader type="card, article" class="rounded-lg" />
  </template>

  <v-card v-else-if="loaded && !channel" variant="outlined" class="pa-6 text-center">
    <div class="text-h6 font-weight-bold mb-2">Not found</div>
    <div class="text-body-2 text-medium-emphasis mb-4">This channel could not be found.</div>
    <v-btn variant="outlined" :to="{ name: 'channels-list' }">Back to channels</v-btn>
  </v-card>

  <template v-else-if="channel">
    <v-tabs v-model="activeTab" color="primary" class="mb-4">
      <v-tab value="videos" prepend-icon="mdi-video-outline">Videos</v-tab>
      <v-tab value="setup" prepend-icon="mdi-cog-outline">Setup</v-tab>
      <v-tab value="analytics" prepend-icon="mdi-chart-line">Analytics</v-tab>
    </v-tabs>

    <v-window v-model="activeTab">
      <v-window-item value="videos">
        <ChannelWorkTab :channel="channel" />
      </v-window-item>
      <v-window-item value="setup">
        <ChannelSetupTab :channel="channel" />
      </v-window-item>
      <v-window-item value="analytics">
        <ChannelAnalyticsTab :channel="channel" />
      </v-window-item>
    </v-window>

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
