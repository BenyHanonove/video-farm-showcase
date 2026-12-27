<script setup lang="ts">
import { ref } from 'vue'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import type { IPitch } from '@pitches/types/IPitch.types'

const model = defineModel<boolean>({ required: true })
const props = defineProps<{
  pitch: IPitch | null
}>()

const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const commentText = ref('')
const reason = ref('')
const busy = ref(false)

const handleApprove = async () => {
  if (!props.pitch) return
  busy.value = true
  const ok = await pitchesStore.approvePitch(props.pitch.id, props.pitch.timestamp, reason.value)
  busy.value = false
  if (ok) {
    snackbar.success('Pitch approved — video production queued')
    reason.value = ''
    model.value = false
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}

const handleReject = async () => {
  if (!props.pitch) return
  busy.value = true
  const ok = await pitchesStore.rejectPitch(props.pitch.id, props.pitch.timestamp, reason.value)
  busy.value = false
  if (ok) {
    snackbar.info('Pitch rejected')
    reason.value = ''
    model.value = false
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}

const handleComment = async () => {
  if (!props.pitch || !commentText.value.trim()) return
  busy.value = true
  const ok = await pitchesStore.commentPitch(
    props.pitch.id,
    commentText.value.trim(),
    props.pitch.timestamp,
  )
  busy.value = false
  if (ok) {
    snackbar.success('Revision comment submitted')
    commentText.value = ''
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="720" scrollable>
    <v-card v-if="pitch" class="pa-2">
      <v-progress-linear v-if="pitchesStore.loadingDetail" indeterminate color="primary" />
      <v-card-title class="d-flex align-center justify-space-between">
        <span class="text-h6 font-weight-bold">{{ pitch.title || 'Untitled Pitch' }}</span>
        <StatusChip :status="pitch.status" />
      </v-card-title>

      <v-card-text>
        <v-alert v-if="pitch.failure" type="error" variant="tonal" class="mb-4">
          Failed at {{ pitch.failure.step }}: {{ pitch.failure.message }}
        </v-alert>

        <v-img
          v-if="pitch.conceptThumbUrl"
          :src="pitch.conceptThumbUrl"
          max-height="260"
          cover
          rounded="lg"
          class="mb-4"
        />

        <v-row v-if="pitch.brief" dense class="mb-4">
          <v-col cols="12">
            <v-card variant="outlined" class="pa-3 mb-2">
              <div class="text-caption text-medium-emphasis">Hook</div>
              <div class="text-body-2 mt-1">{{ pitch.brief.hook }}</div>
            </v-card>
            <v-card variant="outlined" class="pa-3 mb-2">
              <div class="text-caption text-medium-emphasis">Story</div>
              <div class="text-body-2 mt-1">{{ pitch.brief.story }}</div>
            </v-card>
            <v-card variant="outlined" class="pa-3 mb-2">
              <div class="text-caption text-medium-emphasis">Angle</div>
              <div class="text-body-2 mt-1">{{ pitch.brief.angle }}</div>
            </v-card>
            <v-card variant="outlined" class="pa-3">
              <div class="text-caption text-medium-emphasis">Ending</div>
              <div class="text-body-2 mt-1">{{ pitch.brief.ending }}</div>
            </v-card>
          </v-col>
        </v-row>

        <v-divider class="my-4" />

        <div class="text-subtitle-2 font-weight-bold mb-2">Request AI Revision</div>
        <div class="d-flex ga-2 mb-4">
          <v-text-field
            v-model="commentText"
            label="Revision comment"
            placeholder="Ask to sharpen the hook or change the angle..."
            class="flex-grow-1"
          />
          <v-btn
            color="secondary"
            :loading="busy"
            :disabled="!commentText.trim()"
            @click="handleComment"
          >
            Revise
          </v-btn>
        </div>

        <v-text-field
          v-model="reason"
          label="Approval / Rejection Note (optional)"
          class="mb-2"
        />
      </v-card-text>

      <v-card-actions class="px-4 pb-4">
        <v-btn variant="text" @click="model = false">Close</v-btn>
        <v-spacer />
        <v-btn
          color="error"
          variant="tonal"
          prepend-icon="mdi-close-circle-outline"
          :loading="busy"
          :disabled="pitch.status !== 'pending_review'"
          @click="handleReject"
        >
          Reject
        </v-btn>
        <v-btn
          color="success"
          prepend-icon="mdi-check-circle-outline"
          :loading="busy"
          :disabled="pitch.status !== 'pending_review'"
          @click="handleApprove"
        >
          Approve
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
