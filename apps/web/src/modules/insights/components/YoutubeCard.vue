<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Loader2, RefreshCw, Unlink, Youtube } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import type { IChannel } from '@channels/types/IChannel.types'
import { InsightsStore } from '@insights/composables/insights.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  channel: IChannel
}>()

const emit = defineEmits<{
  synced: []
}>()

const insightsStore = InsightsStore()
const snackbar = SnackbarStore()

const busy = ref(false)
const isLinked = computed(() => insightsStore.isChannelLinked(props.channel.id))

onMounted(() => {
  if (!insightsStore.youtubeLinksLoaded) {
    void insightsStore.fetchYoutubeLinks()
  }
})

const handleLinkYoutube = async () => {
  busy.value = true
  const res = await insightsStore.linkYoutube(props.channel.id)
  busy.value = false
  if (res?.authorizeUrl) {
    window.open(res.authorizeUrl, '_blank', 'noopener,noreferrer')
    snackbar.info('Opened YouTube OAuth authorization in a new tab')
  } else if (res) {
    snackbar.success('YouTube channel linked')
    await insightsStore.fetchYoutubeLinks()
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
    await insightsStore.fetchYoutubeLinks()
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
  <Card class="p-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="text-lg font-semibold">YouTube Connection</div>
        <div class="mt-1 text-sm text-muted-foreground">
          {{
            isLinked
              ? 'Connected to YouTube. Sync metrics or unlink this channel.'
              : 'Connect OAuth to sync channel and video analytics from YouTube.'
          }}
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          v-if="!isLinked"
          type="button"
          :disabled="busy"
          @click="handleLinkYoutube"
        >
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          <Youtube v-else class="size-4" />
          Link YouTube
        </Button>
        <template v-else>
          <Button
            type="button"
            variant="secondary"
            :disabled="busy"
            @click="handleSyncYoutube"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <RefreshCw v-else class="size-4" />
            Sync Now
          </Button>
          <Button
            type="button"
            variant="destructive"
            :disabled="busy"
            @click="handleUnlinkYoutube"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <Unlink v-else class="size-4" />
            Unlink
          </Button>
        </template>
      </div>
    </div>
  </Card>
</template>
