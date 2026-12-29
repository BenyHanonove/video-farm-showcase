<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import BibleEditorCard from '@channels/components/BibleEditorCard.vue'
import ChannelModelsPanel from '@channels/components/ChannelModelsPanel.vue'
import ChannelSettingsPanel from '@channels/components/ChannelSettingsPanel.vue'
import { usePolling } from '@shared/composables/usePolling.composable'
import { formatDateTime } from '@shared/utils/formatters.util'

const route = useRoute()
const router = useRouter()
const channelsStore = ChannelsStore()

const activeTab = ref('bible')
const channelId = computed(() => String(route.params.id ?? ''))
const channel = computed(() => channelsStore.selectedChannel)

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
        variant="outlined"
        prepend-icon="mdi-lightbulb-outline"
        @click="router.push({ name: 'pitches-list', query: { channelId } })"
      >
        View Pitches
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
    <v-row dense class="mb-4">
      <v-col v-for="n in 4" :key="n" cols="12" sm="3">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </v-row>
    <v-skeleton-loader type="card, article" class="rounded-lg" />
  </template>

  <template v-else-if="channel">
    <v-row dense class="mb-4">
      <v-col cols="12" sm="3">
        <MetricCard
          title="Channel Status"
          :value="channel.status"
          icon="mdi-check-decagram"
          color="primary"
          size="compact"
        >
          <template #value>
            <span class="text-capitalize">{{ channel.status.replace(/_/g, ' ') }}</span>
          </template>
        </MetricCard>
      </v-col>
      <v-col cols="12" sm="3">
        <MetricCard
          title="Bible Status"
          :value="channel.bibleStatus"
          icon="mdi-book-open-variant"
          color="secondary"
          size="compact"
        >
          <template #value>
            <span class="text-capitalize">{{ channel.bibleStatus.replace(/_/g, ' ') }}</span>
          </template>
        </MetricCard>
      </v-col>
      <v-col cols="12" sm="3">
        <MetricCard
          title="Language"
          :value="channel.language.toUpperCase()"
          icon="mdi-translate"
          color="info"
          size="compact"
        />
      </v-col>
      <v-col cols="12" sm="3">
        <MetricCard
          title="Updated"
          :value="formatDateTime(channel.timestamp)"
          icon="mdi-clock-outline"
          color="accent"
          size="compact"
        />
      </v-col>
    </v-row>

    <v-tabs v-model="activeTab" color="primary" class="mb-4">
      <v-tab value="bible" prepend-icon="mdi-book-open-page-variant">Bible</v-tab>
      <v-tab value="models" prepend-icon="mdi-tune">Model Overrides</v-tab>
      <v-tab value="settings" prepend-icon="mdi-cog-outline">Settings</v-tab>
    </v-tabs>

    <v-window v-model="activeTab">
      <v-window-item value="bible">
        <BibleEditorCard :channel="channel" />
      </v-window-item>
      <v-window-item value="models">
        <ChannelModelsPanel :channel-id="channel.id" />
      </v-window-item>
      <v-window-item value="settings">
        <ChannelSettingsPanel :channel="channel" />
      </v-window-item>
    </v-window>
  </template>
</template>
