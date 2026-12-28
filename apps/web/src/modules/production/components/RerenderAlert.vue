<script setup lang="ts">
import { computed, ref } from 'vue'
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
    <v-alert v-if="video.failure && !hideFailure" type="error" variant="tonal" class="mb-3">
      The rerender failed at {{ video.failure.step }}: {{ video.failure.message }}
    </v-alert>
    <v-alert type="warning" variant="tonal" class="mb-4">
      <div class="d-flex flex-wrap align-center ga-3">
        <span class="flex-grow-1">The script changed after the last render. Rerender it, or undo the change.</span>
        <v-btn
          color="warning"
          variant="flat"
          :loading="busy"
          :disabled="disabled"
          @click="asked = { id: video.id, timestamp: video.timestamp }"
        >
          Rerender
        </v-btn>
      </div>
    </v-alert>
  </template>

  <v-dialog :model-value="asked !== null" max-width="460" @update:model-value="asked = null">
    <v-card class="pa-2">
      <v-card-title class="text-h6">Render this video again?</v-card-title>
      <v-card-text>
        This costs money: the changed scenes get new pictures and voices. On live, scene files expire after 14 days, so
        an old video may pay for all of its assets again.
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="asked = null">Cancel</v-btn>
        <v-btn color="warning" variant="flat" @click="confirm">Start paid rerender</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
