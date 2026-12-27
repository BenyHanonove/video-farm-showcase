<script setup lang="ts">
import { ref } from 'vue'
import { ProductionStore } from '@production/composables/production.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import {
  RESUMABLE_STEPS,
  type ChangeScope,
  type IVideo,
  type ResumableStep,
} from '@production/types/IProduction.types'
import { formatDuration, formatUsd } from '@shared/utils/formatters.util'

const model = defineModel<boolean>({ required: true })
const props = defineProps<{
  video: IVideo | null
}>()

const productionStore = ProductionStore()
const snackbar = SnackbarStore()

const changeText = ref('')
const changeScope = ref<ChangeScope>('metadata')
const resumeFrom = ref<ResumableStep | undefined>(undefined)
const youtubeVideoId = ref('')
const reason = ref('')
const busy = ref(false)

const handleApprove = async () => {
  if (!props.video) return
  busy.value = true
  const ok = await productionStore.approveVideo(props.video.id, props.video.timestamp, reason.value)
  busy.value = false
  if (ok) {
    snackbar.success('Video approved')
    reason.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleReject = async () => {
  if (!props.video) return
  busy.value = true
  const ok = await productionStore.rejectVideo(props.video.id, props.video.timestamp, reason.value)
  busy.value = false
  if (ok) {
    snackbar.info('Video rejected')
    reason.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleChanges = async () => {
  if (!props.video || !changeText.value.trim()) return
  busy.value = true
  const ok = await productionStore.requestChanges(
    props.video.id,
    changeText.value.trim(),
    changeScope.value,
    props.video.timestamp,
  )
  busy.value = false
  if (ok) {
    snackbar.success('Change request submitted')
    changeText.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleRetry = async () => {
  if (!props.video) return
  busy.value = true
  const ok = await productionStore.retryVideo(props.video.id, resumeFrom.value)
  busy.value = false
  if (ok) {
    snackbar.success('Video retry started')
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleMarkPublished = async () => {
  if (!props.video || !youtubeVideoId.value.trim()) return
  busy.value = true
  const ok = await productionStore.markPublished(
    props.video.id,
    youtubeVideoId.value.trim(),
    props.video.timestamp,
  )
  busy.value = false
  if (ok) {
    snackbar.success('Video marked as published')
    youtubeVideoId.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="820" scrollable>
    <v-card v-if="video" class="pa-2">
      <v-progress-linear v-if="productionStore.loadingDetail" indeterminate color="primary" />
      <v-card-title class="d-flex align-center justify-space-between">
        <span class="text-h6 font-weight-bold">{{ video.package?.title || `Video ${video.id}` }}</span>
        <StatusChip :status="video.status" />
      </v-card-title>

      <v-card-text>
        <v-alert v-if="video.failure" type="error" variant="tonal" class="mb-4">
          Failed at {{ video.failure.step }}: {{ video.failure.message }}
        </v-alert>

        <v-row dense class="mb-4">
          <v-col cols="6" sm="3">
            <MetricCard title="Total Cost" :value="formatUsd(video.totalCostUsd)" />
          </v-col>
          <v-col cols="6" sm="3">
            <MetricCard title="Duration" :value="formatDuration(video.durationSec)" />
          </v-col>
          <v-col cols="6" sm="3">
            <MetricCard title="Scenes" :value="video.sceneCount ?? '—'" />
          </v-col>
          <v-col cols="6" sm="3">
            <MetricCard title="Attempt" :value="video.attempt ?? 1" />
          </v-col>
        </v-row>

        <div v-if="video.package" class="mb-4">
          <v-img
            v-if="video.package.thumbUrl"
            :src="video.package.thumbUrl"
            max-height="240"
            cover
            rounded="lg"
            class="mb-3"
          />
          <v-card variant="outlined" class="pa-3 mb-3">
            <div class="text-caption text-medium-emphasis">Description</div>
            <div class="text-body-2 mt-1">{{ video.package.description }}</div>
            <div class="d-flex flex-wrap ga-1 mt-2">
              <v-chip v-for="tag in video.package.tags" :key="tag" size="x-small" variant="tonal">
                {{ tag }}
              </v-chip>
            </div>
          </v-card>
          <div class="d-flex flex-wrap ga-2">
            <v-btn
              v-if="video.package.videoUrl"
              :href="video.package.videoUrl"
              target="_blank"
              variant="outlined"
              prepend-icon="mdi-play-circle-outline"
            >
              Open Video URL
            </v-btn>
            <v-btn
              v-if="video.drive?.webViewLink"
              :href="video.drive.webViewLink"
              target="_blank"
              variant="outlined"
              prepend-icon="mdi-google-drive"
            >
              Open in Drive
            </v-btn>
          </div>
        </div>

        <v-divider class="my-4" />
        <div class="text-subtitle-2 font-weight-bold mb-2">Pipeline Steps</div>
        <div class="d-flex flex-wrap ga-2 mb-4">
          <v-chip
            v-for="(state, stepName) in video.steps"
            :key="stepName"
            :color="state.status === 'done' ? 'success' : state.status === 'failed' ? 'error' : 'secondary'"
            variant="tonal"
          >
            {{ stepName }}: {{ state.status }} ({{ formatUsd(state.costUsd) }})
          </v-chip>
        </div>

        <v-divider class="my-4" />
        <div class="text-subtitle-2 font-weight-bold mb-2">Request Changes</div>
        <v-row dense class="mb-3">
          <v-col cols="12" sm="4">
            <v-select
              v-model="changeScope"
              :items="['metadata', 'thumbnail', 'rebuild']"
              label="Scope"
            />
          </v-col>
          <v-col cols="12" sm="8" class="d-flex ga-2 align-start">
            <v-text-field v-model="changeText" label="Change instructions" class="flex-grow-1" />
            <v-btn color="warning" :loading="busy" :disabled="!changeText.trim()" @click="handleChanges">
              Submit
            </v-btn>
          </v-col>
        </v-row>

        <v-divider class="my-4" />
        <div class="text-subtitle-2 font-weight-bold mb-2">Retry Failed Build</div>
        <v-row dense class="mb-3">
          <v-col cols="12" sm="6">
            <v-select
              v-model="resumeFrom"
              :items="[...RESUMABLE_STEPS]"
              label="Resume from step (optional)"
              clearable
            />
          </v-col>
          <v-col cols="12" sm="6" class="d-flex align-center">
            <v-btn color="secondary" prepend-icon="mdi-replay" :loading="busy" @click="handleRetry">
              Retry Build
            </v-btn>
          </v-col>
        </v-row>

        <v-divider class="my-4" />
        <div class="text-subtitle-2 font-weight-bold mb-2">Mark Published</div>
        <div class="d-flex ga-2 align-start">
          <v-text-field
            v-model="youtubeVideoId"
            label="YouTube Video ID (11 chars)"
            placeholder="dQw4w9WgXcQ"
            class="flex-grow-1"
          />
          <v-btn
            color="primary"
            prepend-icon="mdi-youtube"
            :loading="busy"
            :disabled="youtubeVideoId.trim().length !== 11"
            @click="handleMarkPublished"
          >
            Mark Published
          </v-btn>
        </div>
      </v-card-text>

      <v-card-actions class="px-4 pb-4">
        <v-btn variant="text" @click="model = false">Close</v-btn>
        <v-spacer />
        <v-btn
          color="error"
          variant="tonal"
          prepend-icon="mdi-close-circle-outline"
          :loading="busy"
          :disabled="video.status !== 'awaiting_approval'"
          @click="handleReject"
        >
          Reject
        </v-btn>
        <v-btn
          color="success"
          prepend-icon="mdi-check-circle-outline"
          :loading="busy"
          :disabled="video.status !== 'awaiting_approval'"
          @click="handleApprove"
        >
          Approve
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
