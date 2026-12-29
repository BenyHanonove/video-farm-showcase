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
const activeControlTab = ref<'revise' | 'note'>('revise')

const revisionQuickPrompts = [
  { label: 'Sharper hook', prompt: 'Make the hook punchier and shorter' },
  { label: 'More suspense', prompt: 'Heighten the tension and pacing in the story' },
  { label: 'Shift angle', prompt: 'Try a fresh storytelling angle on this topic' },
]

const applyQuickPrompt = (prompt: string) => {
  commentText.value = prompt
}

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
  <v-dialog v-model="model" max-width="960" scrollable>
    <v-card v-if="pitch" class="pitch-review-card">
      <v-progress-linear v-if="pitchesStore.loadingDetail" indeterminate color="primary" />

      <!-- Header -->
      <div class="d-flex align-start justify-space-between ga-4 px-6 py-4">
        <div class="min-w-0 flex-grow-1">
          <div class="d-flex flex-wrap align-center ga-3">
            <h2 class="text-h6 font-weight-bold text-high-emphasis pitch-title">
              {{ pitch.title || 'Untitled Pitch' }}
            </h2>
            <StatusChip :status="pitch.status" class="px-3" />
          </div>
          <div v-if="pitch.revision" class="text-caption text-medium-emphasis mt-1">
            Revision {{ pitch.revision }}
          </div>
        </div>
        <v-btn
          icon="mdi-close"
          variant="text"
          density="comfortable"
          aria-label="Close"
          @click="model = false"
        />
      </div>

      <v-divider />

      <v-card-text class="px-6 py-5">
        <v-alert v-if="pitch.failure" type="error" variant="tonal" class="mb-4">
          Failed at {{ pitch.failure.step }}: {{ pitch.failure.message }}
        </v-alert>

        <!-- Balanced 2-Column Masonry: (Thumbnail + Story) | (Hook + Angle + Ending) -->
        <div
          v-if="pitch.conceptThumbUrl || pitch.brief"
          class="pitch-grid mb-4"
          :class="{ 'pitch-grid--no-thumb': !pitch.conceptThumbUrl }"
        >
          <!-- Left Column -->
          <div class="d-flex flex-column ga-4 min-w-0">
            <v-sheet
              v-if="pitch.conceptThumbUrl"
              color="background"
              rounded="lg"
              border
              class="overflow-hidden"
            >
              <v-img
                :src="pitch.conceptThumbUrl"
                :aspect-ratio="16 / 9"
                class="w-100"
              />
            </v-sheet>

            <v-sheet
              v-if="!pitch.conceptThumbUrl && pitch.brief"
              rounded="lg"
              border
              class="pa-4 pitch-hook-card"
            >
              <div class="pitch-eyebrow text-primary mb-2">Hook</div>
              <div class="text-body-1 font-weight-medium pitch-hook-text">
                {{ pitch.brief.hook }}
              </div>
            </v-sheet>

            <v-sheet
              v-if="pitch.brief"
              color="surface-subtle"
              rounded="lg"
              border
              class="pa-4 flex-grow-1"
            >
              <div class="d-flex align-center justify-space-between ga-2 mb-2">
                <span class="pitch-eyebrow text-medium-emphasis">Story</span>
                <span class="text-caption text-medium-emphasis">Setup &amp; Escalation</span>
              </div>
              <div class="text-body-2 pitch-body-text">{{ pitch.brief.story }}</div>
            </v-sheet>
          </div>

          <!-- Right Column -->
          <div v-if="pitch.brief" class="d-flex flex-column ga-4 min-w-0">
            <v-sheet
              v-if="pitch.conceptThumbUrl"
              rounded="lg"
              border
              class="pa-4 pitch-hook-card"
            >
              <div class="pitch-eyebrow text-primary mb-2">Hook</div>
              <div class="text-body-1 font-weight-medium pitch-hook-text">
                {{ pitch.brief.hook }}
              </div>
            </v-sheet>

            <v-sheet color="surface-subtle" rounded="lg" border class="pa-4">
              <div class="pitch-eyebrow text-medium-emphasis mb-2">Angle</div>
              <div class="text-body-2 pitch-body-text">{{ pitch.brief.angle }}</div>
            </v-sheet>

            <v-sheet rounded="lg" border class="pa-4 flex-grow-1 pitch-ending-card">
              <div class="d-flex align-center justify-space-between ga-2 mb-2">
                <span class="pitch-eyebrow text-warning">Ending</span>
                <span class="text-caption text-medium-emphasis">Payoff</span>
              </div>
              <div class="text-body-2 pitch-body-text">{{ pitch.brief.ending }}</div>
            </v-sheet>
          </div>
        </div>

        <!-- Compact Tabbed Controls: AI Revision & Decision Note -->
        <v-sheet color="surface-subtle" rounded="lg" border class="pa-4">
          <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-3">
            <v-btn-toggle
              v-model="activeControlTab"
              mandatory
              rounded="lg"
              color="primary"
              variant="outlined"
              divided
              class="pitch-control-toggle"
            >
              <v-btn value="revise" height="34" class="text-none px-4">
                Request AI Revision
              </v-btn>
              <v-btn value="note" height="34" class="text-none px-4">
                Decision Note
                <v-badge
                  v-if="reason.trim()"
                  dot
                  inline
                  color="primary"
                  class="ml-1"
                />
              </v-btn>
            </v-btn-toggle>
            <span class="text-caption text-medium-emphasis">
              {{
                activeControlTab === 'revise'
                  ? 'Refine hook, story, or angle'
                  : 'Optional note saved with Approve or Reject'
              }}
            </span>
          </div>

          <div v-if="activeControlTab === 'revise'" class="d-flex flex-column ga-3">
            <div class="d-flex flex-column flex-sm-row align-stretch align-sm-center ga-3">
              <v-text-field
                v-model="commentText"
                placeholder="Ask to sharpen the hook, adjust pacing, or change the angle..."
                bg-color="background"
                class="flex-grow-1"
                @keyup.enter="handleComment"
              />
              <v-btn
                color="secondary"
                variant="tonal"
                height="40"
                class="px-5"
                :loading="busy"
                :disabled="!commentText.trim()"
                @click="handleComment"
              >
                Revise
              </v-btn>
            </div>
            <div class="d-flex flex-wrap align-center ga-2">
              <span class="text-caption text-medium-emphasis mr-1">Quick prompts:</span>
              <v-chip
                v-for="item in revisionQuickPrompts"
                :key="item.label"
                :label="false"
                rounded="pill"
                size="small"
                density="comfortable"
                variant="outlined"
                class="cursor-pointer px-3"
                @click="applyQuickPrompt(item.prompt)"
              >
                {{ item.label }}
              </v-chip>
            </div>
          </div>

          <div v-else>
            <v-text-field
              v-model="reason"
              placeholder="Optional note for this decision..."
              bg-color="background"
            />
          </div>
        </v-sheet>
      </v-card-text>

      <v-divider />

      <v-card-actions class="px-6 py-3 ga-2 bg-surface-subtle">
        <v-btn variant="text" height="38" class="px-4" @click="model = false">Close</v-btn>
        <v-spacer />
        <v-btn
          color="error"
          variant="tonal"
          height="38"
          class="px-4"
          prepend-icon="mdi-close-circle-outline"
          :loading="busy"
          :disabled="pitch.status !== 'pending_review'"
          @click="handleReject"
        >
          Reject
        </v-btn>
        <v-btn
          color="success"
          variant="flat"
          height="38"
          class="px-5"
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

<style scoped>
.pitch-title {
  line-height: 1.3;
  word-break: break-word;
}

.pitch-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}

@media (min-width: 960px) {
  .pitch-grid {
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    align-items: stretch;
  }

  .pitch-grid--no-thumb {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.pitch-eyebrow {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.pitch-hook-card {
  background-color: color-mix(
    in srgb,
    rgb(var(--v-theme-primary)) 7%,
    rgb(var(--v-theme-surface-subtle))
  );
  border-left: 3px solid rgb(var(--v-theme-primary)) !important;
}

.pitch-hook-text {
  line-height: 1.55;
}

.pitch-body-text {
  line-height: 1.65;
}

.pitch-ending-card {
  background-color: color-mix(
    in srgb,
    rgb(var(--v-theme-warning)) 6%,
    rgb(var(--v-theme-surface-subtle))
  );
  border-left: 3px solid rgb(var(--v-theme-warning)) !important;
}

.pitch-control-toggle {
  height: auto !important;
}
</style>
