<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
const activeActionTab = ref<'changes' | 'retry' | 'publish'>('changes')
const isPlayingVideo = ref(false)

watch([model, () => props.video?.id], () => {
  isPlayingVideo.value = false
})

const hasMediaStage = computed(
  () => Boolean(props.video?.package?.thumbUrl || props.video?.package?.videoUrl),
)

const STEP_ORDER = ['research', 'script', 'scenes', 'planScenes', 'voice', 'image', 'assets', 'finalize', 'manifest', 'render']

const orderedSteps = computed(() => {
  const steps = props.video?.steps
  if (!steps) return []
  return Object.entries(steps).sort(([a], [b]) => {
    const ia = STEP_ORDER.indexOf(a)
    const ib = STEP_ORDER.indexOf(b)
    if (ia === -1 && ib === -1) return a.localeCompare(b)
    if (ia === -1) return 1
    if (ib === -1) return -1
    return ia - ib
  })
})

const doneStepCount = computed(
  () => orderedSteps.value.filter(([, state]) => state.status === 'done').length,
)

const copyDescription = async () => {
  const text = props.video?.package?.description
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    snackbar.success('Description copied to clipboard')
  } catch {
    snackbar.error('Failed to copy description')
  }
}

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
  <v-dialog v-model="model" max-width="960" scrollable>
    <v-card v-if="video" class="video-review-card">
      <v-progress-linear v-if="productionStore.loadingDetail" indeterminate color="primary" />

      <!-- Header -->
      <div class="d-flex align-start justify-space-between ga-3 px-6 py-4">
        <div class="min-w-0 flex-grow-1">
          <div class="d-flex flex-wrap align-center ga-2">
            <h2 class="text-h6 font-weight-bold text-high-emphasis video-title">
              {{ video.package?.title || `Video ${video.id}` }}
            </h2>
            <StatusChip :status="video.status" />
          </div>
          <div class="text-caption text-medium-emphasis mt-1">
            Attempt {{ video.attempt ?? 1 }} · {{ video.sceneCount ?? '—' }} scenes ·
            {{ formatDuration(video.durationSec) }} · {{ formatUsd(video.totalCostUsd) }}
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
        <v-alert v-if="video.failure" type="error" variant="tonal" class="mb-5">
          Failed at {{ video.failure.step }}: {{ video.failure.message }}
        </v-alert>

        <!-- Split Hero: Full Uncropped 16:9 Media Stage (Click-to-Play) + Metrics & Pipeline Steps -->
        <v-row align="start" class="mb-4">
          <v-col v-if="hasMediaStage" cols="12" md="7">
            <v-sheet color="background" rounded="lg" border class="video-media-frame mb-3">
              <!-- Inline HTML5 Video Player -->
              <template
                v-if="
                  video.package?.videoUrl && (isPlayingVideo || !video.package?.thumbUrl)
                "
              >
                <video
                  :src="video.package.videoUrl"
                  :poster="video.package.thumbUrl"
                  controls
                  :autoplay="isPlayingVideo"
                  playsinline
                  class="video-inline-player"
                />
                <v-btn
                  v-if="video.package.thumbUrl"
                  size="x-small"
                  variant="flat"
                  class="video-back-thumb-btn"
                  prepend-icon="mdi-image-outline"
                  @click="isPlayingVideo = false"
                >
                  Thumbnail
                </v-btn>
              </template>

              <!-- Clickable Uncropped Thumbnail with Play Overlay -->
              <button
                v-else-if="video.package?.thumbUrl && video.package?.videoUrl"
                type="button"
                aria-label="Play video inline"
                class="video-thumb-trigger"
                @click="isPlayingVideo = true"
              >
                <v-img
                  :src="video.package.thumbUrl"
                  :aspect-ratio="16 / 9"
                  class="w-100 h-100"
                />
                <div class="video-thumb-scrim">
                  <div class="video-play-circle">
                    <v-icon icon="mdi-play" size="34" color="white" class="ml-0.5" />
                  </div>
                </div>
                <span class="video-thumb-pill video-thumb-pill--left">Click to play</span>
                <span
                  v-if="video.durationSec"
                  class="video-thumb-pill video-thumb-pill--right video-metric-val"
                >
                  {{ formatDuration(video.durationSec) }}
                </span>
              </button>

              <!-- Static Uncropped Thumbnail when video URL is not available yet -->
              <v-img
                v-else-if="video.package?.thumbUrl"
                :src="video.package.thumbUrl"
                :aspect-ratio="16 / 9"
                class="w-100"
              />
            </v-sheet>

            <div
              v-if="video.package?.videoUrl || video.drive?.webViewLink"
              class="d-flex flex-wrap align-center ga-2"
            >
              <v-btn
                v-if="video.package?.videoUrl && video.package?.thumbUrl"
                variant="tonal"
                color="primary"
                height="38"
                :prepend-icon="isPlayingVideo ? 'mdi-image-outline' : 'mdi-play-circle-outline'"
                @click="isPlayingVideo = !isPlayingVideo"
              >
                {{ isPlayingVideo ? 'Show Thumbnail' : 'Play Video' }}
              </v-btn>
              <v-btn
                v-if="video.package?.videoUrl"
                :href="video.package.videoUrl"
                target="_blank"
                variant="outlined"
                height="38"
                prepend-icon="mdi-open-in-new"
              >
                Open Video URL
              </v-btn>
              <v-btn
                v-if="video.drive?.webViewLink"
                :href="video.drive.webViewLink"
                target="_blank"
                variant="outlined"
                height="38"
                prepend-icon="mdi-google-drive"
              >
                Open in Drive
              </v-btn>
            </div>
          </v-col>

          <v-col cols="12" :md="hasMediaStage ? 5 : 12">
            <!-- Compact 2x2 Metrics Grid -->
            <v-row dense class="mb-3">
              <v-col cols="6" :sm="hasMediaStage ? 6 : 3">
                <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
                  <div class="text-caption text-medium-emphasis">Total Cost</div>
                  <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                    {{ formatUsd(video.totalCostUsd) }}
                  </div>
                </v-sheet>
              </v-col>
              <v-col cols="6" :sm="hasMediaStage ? 6 : 3">
                <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
                  <div class="text-caption text-medium-emphasis">Duration</div>
                  <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                    {{ formatDuration(video.durationSec) }}
                  </div>
                </v-sheet>
              </v-col>
              <v-col cols="6" :sm="hasMediaStage ? 6 : 3">
                <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
                  <div class="text-caption text-medium-emphasis">Scenes</div>
                  <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                    {{ video.sceneCount ?? '—' }}
                  </div>
                </v-sheet>
              </v-col>
              <v-col cols="6" :sm="hasMediaStage ? 6 : 3">
                <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
                  <div class="text-caption text-medium-emphasis">Attempt</div>
                  <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                    {{ video.attempt ?? 1 }}
                  </div>
                </v-sheet>
              </v-col>
            </v-row>

            <!-- Pipeline Steps -->
            <v-sheet
              v-if="orderedSteps.length"
              color="surface-subtle"
              rounded="lg"
              border
              class="pa-3.5"
            >
              <div class="d-flex align-center justify-space-between mb-2.5">
                <span class="video-eyebrow text-medium-emphasis">Pipeline Steps</span>
                <span class="text-caption font-weight-medium text-success">
                  {{ doneStepCount }} / {{ orderedSteps.length }} done
                </span>
              </div>
              <div class="video-steps-grid">
                <v-chip
                  v-for="[stepName, state] in orderedSteps"
                  :key="stepName"
                  :color="
                    state.status === 'done'
                      ? 'success'
                      : state.status === 'failed'
                        ? 'error'
                        : 'secondary'
                  "
                  variant="tonal"
                  size="small"
                  class="video-step-chip justify-space-between"
                >
                  <span class="font-weight-medium text-truncate">{{ stepName }}</span>
                  <span class="ml-2 opacity-80 video-metric-val">
                    {{ formatUsd(state.costUsd) }}
                  </span>
                </v-chip>
              </div>
            </v-sheet>

            <!-- Fallback Drive Link when no media stage is present -->
            <div
              v-if="!hasMediaStage && video.drive?.webViewLink"
              class="d-flex flex-wrap align-center ga-2 mt-3"
            >
              <v-btn
                :href="video.drive.webViewLink"
                target="_blank"
                variant="outlined"
                height="38"
                prepend-icon="mdi-google-drive"
              >
                Open in Drive
              </v-btn>
            </div>
          </v-col>
        </v-row>

        <!-- Description & Tags -->
        <v-sheet
          v-if="video.package"
          color="surface-subtle"
          rounded="lg"
          border
          class="pa-4 mb-5 video-desc-card"
        >
          <div class="d-flex align-center justify-space-between ga-2 mb-2">
            <span class="video-eyebrow text-primary">Description</span>
            <v-btn
              v-if="video.package.description"
              variant="text"
              size="x-small"
              prepend-icon="mdi-content-copy"
              class="text-medium-emphasis"
              @click="copyDescription"
            >
              Copy text
            </v-btn>
          </div>

          <div class="text-body-2 video-desc-text">{{ video.package.description }}</div>

          <template v-if="video.package.tags?.length">
            <v-divider class="my-3" />
            <div class="d-flex flex-wrap align-center ga-1.5">
              <span class="text-caption text-medium-emphasis mr-1">Tags:</span>
              <v-chip
                v-for="tag in video.package.tags"
                :key="tag"
                size="small"
                variant="outlined"
                class="video-tag-chip"
              >
                {{ tag }}
              </v-chip>
            </div>
          </template>
        </v-sheet>

        <!-- Unified Tabbed Action Panel -->
        <v-sheet color="surface-subtle" rounded="lg" border class="pa-4">
          <div class="d-flex flex-wrap align-center justify-space-between ga-2 mb-3">
            <v-btn-toggle
              v-model="activeActionTab"
              mandatory
              density="compact"
              rounded="lg"
              color="primary"
              variant="outlined"
              divided
            >
              <v-btn value="changes" size="small" class="text-none">Request Changes</v-btn>
              <v-btn value="retry" size="small" class="text-none">Retry Build</v-btn>
              <v-btn value="publish" size="small" class="text-none">Mark Published</v-btn>
            </v-btn-toggle>
            <span class="text-caption text-medium-emphasis">
              {{
                activeActionTab === 'changes'
                  ? 'Send feedback to regenerate metadata, thumbnail, or full build'
                  : activeActionTab === 'retry'
                    ? 'Resume from a specific step or restart from scratch'
                    : 'Attach the 11-character YouTube video ID once uploaded'
              }}
            </span>
          </div>

          <!-- Tab 1: Request Changes -->
          <v-row v-if="activeActionTab === 'changes'" dense align="center">
            <v-col cols="12" sm="3">
              <v-select
                v-model="changeScope"
                :items="['metadata', 'thumbnail', 'rebuild']"
                label="Scope"
                bg-color="background"
              />
            </v-col>
            <v-col cols="12" sm="7">
              <v-text-field
                v-model="changeText"
                placeholder="Describe what to change..."
                bg-color="background"
                @keyup.enter="handleChanges"
              />
            </v-col>
            <v-col cols="12" sm="2">
              <v-btn
                color="warning"
                variant="tonal"
                height="40"
                block
                :loading="busy"
                :disabled="!changeText.trim()"
                @click="handleChanges"
              >
                Submit
              </v-btn>
            </v-col>
          </v-row>

          <!-- Tab 2: Retry Build -->
          <div
            v-else-if="activeActionTab === 'retry'"
            class="d-flex flex-column flex-sm-row align-stretch align-sm-center ga-2"
          >
            <v-select
              v-model="resumeFrom"
              :items="[...RESUMABLE_STEPS]"
              placeholder="Resume from step (optional)"
              clearable
              bg-color="background"
              class="flex-grow-1"
            />
            <v-btn
              color="secondary"
              variant="tonal"
              height="40"
              prepend-icon="mdi-replay"
              :loading="busy"
              @click="handleRetry"
            >
              Retry
            </v-btn>
          </div>

          <!-- Tab 3: Mark Published -->
          <div v-else class="d-flex flex-column flex-sm-row align-stretch align-sm-center ga-2">
            <v-text-field
              v-model="youtubeVideoId"
              maxlength="11"
              placeholder="YouTube ID (11 chars)"
              bg-color="background"
              class="flex-grow-1"
              @keyup.enter="handleMarkPublished"
            />
            <v-btn
              color="primary"
              variant="flat"
              height="40"
              prepend-icon="mdi-youtube"
              :loading="busy"
              :disabled="youtubeVideoId.trim().length !== 11"
              @click="handleMarkPublished"
            >
              Publish
            </v-btn>
          </div>
        </v-sheet>
      </v-card-text>

      <v-divider />

      <v-card-actions class="px-6 py-3 bg-surface-subtle">
        <v-btn variant="text" height="38" @click="model = false">Close</v-btn>
        <v-spacer />
        <v-btn
          color="error"
          variant="tonal"
          height="38"
          prepend-icon="mdi-close-circle-outline"
          :loading="busy"
          :disabled="video.status !== 'awaiting_approval'"
          @click="handleReject"
        >
          Reject
        </v-btn>
        <v-btn
          color="success"
          variant="flat"
          height="38"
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

<style scoped>
.video-title {
  line-height: 1.3;
  word-break: break-word;
}

.video-media-frame {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background-color: #0b090d !important;
}

.video-inline-player {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background-color: #000;
}

.video-back-thumb-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  background-color: rgba(14, 11, 16, 0.78) !important;
  color: #fff !important;
  backdrop-filter: blur(6px);
}

.video-thumb-trigger {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.video-thumb-scrim {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at center, rgba(0, 0, 0, 0.14) 0%, rgba(0, 0, 0, 0.42) 100%);
  transition: opacity 180ms ease;
}

.video-play-circle {
  width: 64px;
  height: 64px;
  border-radius: 9999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: rgba(14, 11, 16, 0.72);
  border: 2px solid rgba(255, 255, 255, 0.85);
  backdrop-filter: blur(6px);
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.45);
  transition:
    transform 180ms ease,
    background-color 180ms ease,
    border-color 180ms ease;
}

.video-thumb-trigger:hover .video-play-circle,
.video-thumb-trigger:focus-visible .video-play-circle {
  transform: scale(1.08);
  background-color: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
}

.video-thumb-pill {
  position: absolute;
  bottom: 10px;
  padding: 3px 9px;
  border-radius: 6px;
  font-size: 0.75rem;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.95);
  background-color: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(4px);
}

.video-thumb-pill--left {
  left: 10px;
}

.video-thumb-pill--right {
  right: 10px;
}

.video-eyebrow {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.video-metric-val {
  font-variant-numeric: tabular-nums;
}

.video-steps-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.video-step-chip {
  width: 100%;
}

.video-step-chip :deep(.v-chip__content) {
  width: 100%;
  justify-content: space-between;
}

.video-desc-card {
  border-left: 3px solid rgb(var(--v-theme-primary)) !important;
}

.video-desc-text {
  line-height: 1.7;
  white-space: pre-line;
}

.video-tag-chip {
  opacity: 0.9;
}
</style>
