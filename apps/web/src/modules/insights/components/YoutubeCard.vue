<script setup lang="ts">
import { ref } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import type { IChannel } from '@channels/types/IChannel.types'
import { InsightsStore } from '@insights/composables/insights.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  channel: IChannel
}>()

const emit = defineEmits<{
  synced: []
}>()

const channelsStore = ChannelsStore()
const insightsStore = InsightsStore()
const snackbar = SnackbarStore()

const busy = ref(false)

const handleLinkYoutube = async () => {
  busy.value = true
  const res = await insightsStore.linkYoutube(props.channel.id)
  busy.value = false
  if (res?.authorizeUrl) {
    window.open(res.authorizeUrl, '_blank', 'noopener,noreferrer')
    snackbar.info('Opened YouTube OAuth authorization in a new tab')
  } else if (res) {
    snackbar.success('YouTube channel linked')
    await channelsStore.fetchChannel(props.channel.id)
  } else if (insightsStore.error) {
    snackbar.error(insightsStore.error)
  }
}

const handleUnlinkYoutube = async () => {
  busy.value = true
  const ok = await insightsStore.unlinkYoutube(props.channel.id)
  busy.value = false
  if (ok) {
    snackbar.info('YouTube channel unlinked')
    await channelsStore.fetchChannel(props.channel.id)
  } else if (insightsStore.error) {
    snackbar.error(insightsStore.error)
  }
}

const handleSyncYoutube = async () => {
  busy.value = true
  const ok = await insightsStore.syncYoutube(props.channel.id)
  busy.value = false
  if (ok) {
    snackbar.success('YouTube sync triggered')
    emit('synced')
  } else if (insightsStore.error) {
    snackbar.error(insightsStore.error)
  }
}
</script>

<template>
  <v-card class="pa-4">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3">
      <div>
        <div class="text-h6 font-weight-bold">YouTube Connection</div>
        <div class="text-body-2 text-medium-emphasis mt-1">
          {{
            channel.youtubeLinked
              ? 'Connected to YouTube. Sync metrics or unlink this channel.'
              : 'Connect OAuth to sync channel and video analytics from YouTube.'
          }}
        </div>
      </div>
      <div class="d-flex flex-wrap align-center ga-2">
        <v-btn
          v-if="!channel.youtubeLinked"
          color="primary"
          prepend-icon="mdi-youtube"
          :loading="busy"
          @click="handleLinkYoutube"
        >
          Link YouTube
        </v-btn>
        <template v-else>
          <v-btn
            color="secondary"
            variant="tonal"
            prepend-icon="mdi-sync"
            :loading="busy"
            @click="handleSyncYoutube"
          >
            Sync Now
          </v-btn>
          <v-btn
            color="error"
            variant="tonal"
            prepend-icon="mdi-link-off"
            :loading="busy"
            @click="handleUnlinkYoutube"
          >
            Unlink
          </v-btn>
        </template>
      </div>
    </div>
  </v-card>
</template>
