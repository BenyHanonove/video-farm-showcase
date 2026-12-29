<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import BibleEditorCard from '@channels/components/BibleEditorCard.vue'
import ChannelModelsPanel from '@channels/components/ChannelModelsPanel.vue'
import ChannelSettingsPanel from '@channels/components/ChannelSettingsPanel.vue'
import ChannelWorkTab from '@channels/components/ChannelWorkTab.vue'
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
const channel = computed(() => channelsStore.selectedChannel)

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
        <div class="d-flex flex-column ga-6">
          <BibleEditorCard :channel="channel" />
          <ChannelModelsPanel :channel-id="channel.id" />
          <ChannelSettingsPanel :channel="channel" />
        </div>
      </v-window-item>
      <v-window-item value="analytics">
        <v-card variant="outlined" class="pa-6 text-center text-medium-emphasis">
          Analytics will appear here.
        </v-card>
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
