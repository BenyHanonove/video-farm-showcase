<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { FileText } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@ui/tabs'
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

const setTarget = (value: string | number) => {
  if (value === 'video' || value === 'thumbnail') {
    target.value = value
  }
}

const openScript = () => {
  model.value = false
  const channelId = current.value?.channelId
  if (channelId && id.value) {
    void router.push({ name: 'video', params: { id: channelId, videoId: id.value } })
  }
}
</script>

<template>
  <Dialog v-model:open="model">
    <DialogContent
      v-if="model && current"
      :aria-describedby="undefined"
      class="flex max-h-[90vh] flex-col sm:max-w-[720px]"
    >
      <DialogHeader class="flex-row items-center justify-between gap-3 space-y-0 pr-8">
        <DialogTitle class="truncate text-lg font-bold">
          {{ current.package?.title || current.id }}
        </DialogTitle>
        <StatusChip :status="current.status" class="shrink-0" />
      </DialogHeader>

      <div class="space-y-4 overflow-y-auto pr-1">
        <div v-if="current.package?.thumbUrl">
          <img
            :src="current.package.thumbUrl"
            :alt="current.package?.title || current.id"
            class="max-h-[220px] w-full rounded-lg bg-muted/30 object-contain"
          />
          <div v-if="current.package?.thumbNote" class="mt-2 text-xs text-muted-foreground">
            Picture drawn from the note: {{ current.package.thumbNote }}
          </div>
        </div>
        <div v-else-if="current.package?.thumbNote" class="text-xs text-muted-foreground">
          Picture drawn from the note: {{ current.package.thumbNote }}
        </div>

        <Alert v-if="current.status === 'failed' && current.failure" variant="destructive">
          <AlertDescription>
            Failed at {{ current.failure.step }}: {{ current.failure.message }}
          </AlertDescription>
        </Alert>

        <RerenderAlert :video="current" @started="poller.start()" />

        <Alert v-if="!canApply && current.status !== 'changes_requested'" variant="info">
          <AlertDescription>
            The AI answers questions about this video, but nothing can be applied in its current state.
          </AlertDescription>
        </Alert>

        <div class="flex flex-wrap items-center gap-3">
          <Tabs :model-value="target" @update:model-value="setTarget">
            <TabsList>
              <TabsTrigger value="video">Video and script</TabsTrigger>
              <TabsTrigger value="thumbnail">Thumbnail</TabsTrigger>
            </TabsList>
          </Tabs>
          <div class="flex-1" />
          <Button type="button" variant="ghost" size="sm" @click="openScript">
            <FileText class="size-4" />
            Open script
          </Button>
        </div>

        <ChatPanel
          api="production"
          :path="`/videos/${current.id}`"
          :target="target"
          :can-apply="canApply"
          :on-changed="follow.changed"
          :drawing="follow.drawing"
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" @click="model = false">Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
