<script setup lang="ts">
import { computed, ref } from 'vue'
import { HardDrive, Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { ProductionStore } from '@production/composables/production.store'
import { ARCHIVABLE_VIDEO_STATUSES, type IVideo } from '@production/types/IProduction.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  video: IVideo
}>()

const productionStore = ProductionStore()
const snackbar = SnackbarStore()
const busy = ref(false)

const archivable = computed(
  () => Boolean(props.video.package?.videoKey) && ARCHIVABLE_VIDEO_STATUSES.has(props.video.status),
)

// The route only accepts the job, and the job skips an unlinked Drive
const archive = async () => {
  busy.value = true
  const ok = await productionStore.archiveVideo(props.video.id)
  busy.value = false
  if (ok) {
    snackbar.info('Archive started. Nothing is uploaded if Google Drive is not linked.')
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}
</script>

<template>
  <Button
    v-if="archivable"
    type="button"
    size="sm"
    variant="ghost"
    :disabled="busy"
    @click.stop="archive"
  >
    <Loader2 v-if="busy" class="size-4 animate-spin" />
    <HardDrive v-else class="size-4" />
    Archive to Drive
  </Button>
</template>
