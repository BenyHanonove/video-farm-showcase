<script setup lang="ts">
import { computed, ref } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/dialog'
import { ProductionStore } from '@production/composables/production.store'
import type { IVideo } from '@production/types/IProduction.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  video: IVideo
  disabled?: boolean
  // For a page that already shows the failure
  hideFailure?: boolean
}>()
const emit = defineEmits<{ started: [] }>()

const productionStore = ProductionStore()
const snackbar = SnackbarStore()
const busy = ref(false)
// The video as it was when the owner was asked: the server refuses if it changed since
const asked = ref<{ id: string; timestamp: number } | null>(null)

const shown = computed(() => props.video.status === 'awaiting_approval' && props.video.needsRender === true)

const onOpenChange = (open: boolean) => {
  if (!open) asked.value = null
}

const confirm = async () => {
  const video = asked.value
  asked.value = null
  if (!video) return
  busy.value = true
  const ok = await productionStore.rerenderVideo(video.id, video.timestamp)
  busy.value = false
  if (ok) {
    snackbar.success('Rerender started')
    emit('started')
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}
</script>

<template>
  <template v-if="shown">
    <Alert v-if="video.failure && !hideFailure" variant="destructive" class="mb-3">
      <AlertDescription>
        The rerender failed at {{ video.failure.step }}: {{ video.failure.message }}
      </AlertDescription>
    </Alert>
    <Alert variant="warning" class="mb-4">
      <div class="flex flex-wrap items-center gap-3">
        <span class="flex-1">
          The script changed after the last render. Rerender it, or undo the change.
        </span>
        <Button
          type="button"
          class="bg-warning text-warning-foreground hover:bg-warning/90"
          :disabled="disabled || busy"
          @click="asked = { id: video.id, timestamp: video.timestamp }"
        >
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          Rerender
        </Button>
      </div>
    </Alert>
  </template>

  <Dialog :open="asked !== null" @update:open="onOpenChange">
    <DialogContent class="sm:max-w-[460px]">
      <DialogHeader>
        <DialogTitle>Render this video again?</DialogTitle>
        <DialogDescription>
          This costs money: the changed scenes get new pictures and voices. On live, scene files expire after 14 days,
          so an old video may pay for all of its assets again.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="asked = null">Cancel</Button>
        <Button
          type="button"
          class="bg-warning text-warning-foreground hover:bg-warning/90"
          @click="confirm"
        >
          Start paid rerender
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
