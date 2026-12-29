<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { videoTitle } from '@channels/utils/workflow.util'
import RerenderAlert from '@production/components/RerenderAlert.vue'
import { ProductionStore } from '@production/composables/production.store'
import { ACTIVE_VIDEO_STATUSES, CHANGEABLE_VIDEO_STATUSES, type IVideo } from '@production/types/IProduction.types'
import ChatPanel from '@shared/components/chat/ChatPanel.vue'
import { usePolling } from '@shared/composables/usePolling.composable'

const props = defineProps<{
  video: IVideo | null
}>()
const model = defineModel<boolean>({ required: true })

const productionStore = ProductionStore()
const router = useRouter()

const target = ref<'video' | 'thumbnail'>('video')

const id = computed(() => props.video?.id)
// The detail copy has the picture links; the list copy is used until it arrives
const current = computed(() =>
  productionStore.selectedVideo?.id === id.value ? productionStore.selectedVideo : props.video,
)
const canApply = computed(() => CHANGEABLE_VIDEO_STATUSES.has(current.value?.status ?? 'queued'))

// Follows a rerender until the build ends, in review or failed
const poller = usePolling(async () => {
  if (!model.value || !id.value) return false
  const next = await productionStore.refreshVideo(id.value)
  return !next || ACTIVE_VIDEO_STATUSES.has(next.status)
}, 6000)

watch(
  [model, id],
  ([open, videoId]) => {
    poller.stop()
    target.value = 'video'
    if (open && videoId) void productionStore.fetchVideo(videoId)
  },
  { immediate: true },
)

// Both bound to one video, for the chat that keeps them
const follow = computed(() => {
  const videoId = id.value ?? ''
  return {
    changed: () => productionStore.refreshVideo(videoId),
    drawing: async () => {
      const next = await productionStore.refreshVideo(videoId)
      return next ? next.status === 'changes_requested' : null
    },
  }
})

const openScript = () => {
  model.value = false
  const channelId = current.value?.channelId
  if (channelId && id.value) {
    void router.push({ name: 'video', params: { id: channelId, videoId: id.value } })
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="720" scrollable>
    <v-card v-if="model && current" class="pa-2">
      <v-card-title class="d-flex align-center justify-space-between ga-3">
        <span class="text-h6 font-weight-bold text-truncate">{{ videoTitle(current) }}</span>
        <StatusChip :status="current.status" />
      </v-card-title>

      <v-card-text>
        <v-img v-if="current.package?.thumbUrl" :src="current.package.thumbUrl" max-height="220" class="mb-2" />
        <div v-if="current.package?.thumbNote" class="text-caption text-medium-emphasis mb-3">
          Picture drawn from the note: {{ current.package.thumbNote }}
        </div>

        <v-alert v-if="current.status === 'failed' && current.failure" type="error" variant="tonal" class="mb-4">
          Failed at {{ current.failure.step }}: {{ current.failure.message }}
        </v-alert>

        <RerenderAlert :video="current" @started="poller.start()" />

        <v-alert v-if="!canApply && current.status !== 'changes_requested'" type="info" variant="tonal" class="mb-4">
          The AI answers questions about this video, but nothing can be applied in its current state.
        </v-alert>

        <div class="d-flex flex-wrap align-center ga-3 mb-4">
          <v-btn-toggle v-model="target" mandatory color="primary" variant="outlined" density="comfortable">
            <v-btn value="video">Video and script</v-btn>
            <v-btn value="thumbnail">Thumbnail</v-btn>
          </v-btn-toggle>
          <v-spacer />
          <v-btn variant="text" prepend-icon="mdi-script-text-outline" @click="openScript">Open script</v-btn>
        </div>

        <ChatPanel
          api="production"
          :path="`/videos/${current.id}`"
          :target="target"
          :can-apply="canApply"
          :on-changed="follow.changed"
          :drawing="follow.drawing"
        />
      </v-card-text>

      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="model = false">Close</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
