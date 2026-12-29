<script setup lang="ts">
import { computed, ref } from 'vue'
import { stepLabel } from '@channels/utils/workflow.util'
import type { IVideo } from '@production/types/IProduction.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { formatDuration, formatUsd } from '@shared/utils/formatters.util'

const props = defineProps<{
  video: IVideo
}>()

const snackbar = SnackbarStore()
const panel = ref<number | undefined>(0)

const STEP_ORDER = ['research', 'script', 'scenes', 'planScenes', 'voice', 'image', 'assets', 'finalize', 'manifest', 'render']

const orderedSteps = computed(() => {
  const steps = props.video.steps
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

const summaryParts = computed(() => {
  const parts: string[] = []
  if (props.video.totalCostUsd !== undefined) parts.push(formatUsd(props.video.totalCostUsd))
  if (props.video.durationSec) parts.push(formatDuration(props.video.durationSec))
  if (props.video.sceneCount !== undefined) {
    parts.push(`${props.video.sceneCount} ${props.video.sceneCount === 1 ? 'scene' : 'scenes'}`)
  }
  parts.push(`Attempt ${props.video.attempt ?? 1}`)
  return parts
})

const copyDescription = async () => {
  const text = props.video.package?.description
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    snackbar.success('Description copied to clipboard')
  } catch {
    snackbar.error('Failed to copy description')
  }
}
</script>

<template>
  <v-expansion-panels v-model="panel" variant="accordion" class="mt-4">
    <v-expansion-panel>
      <v-expansion-panel-title class="video-details-title">
        <div class="d-flex flex-wrap align-center justify-space-between ga-2 w-100 pr-2">
          <span class="text-subtitle-2 font-weight-bold">Details</span>
          <span class="text-caption text-medium-emphasis video-metric-val">
            {{ summaryParts.join(' · ') }}
          </span>
        </div>
      </v-expansion-panel-title>
      <v-expansion-panel-text class="pt-2">
        <!-- Compact Metrics Grid -->
        <v-row dense class="mb-4">
          <v-col cols="6" sm="3">
            <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
              <div class="text-caption text-medium-emphasis">Total Cost</div>
              <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                {{ formatUsd(video.totalCostUsd) }}
              </div>
            </v-sheet>
          </v-col>
          <v-col cols="6" sm="3">
            <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
              <div class="text-caption text-medium-emphasis">Duration</div>
              <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                {{ formatDuration(video.durationSec) }}
              </div>
            </v-sheet>
          </v-col>
          <v-col cols="6" sm="3">
            <v-sheet color="surface-subtle" rounded="lg" border class="pa-3 h-100">
              <div class="text-caption text-medium-emphasis">Scenes</div>
              <div class="text-h6 font-weight-bold mt-0.5 video-metric-val">
                {{ video.sceneCount ?? '—' }}
              </div>
            </v-sheet>
          </v-col>
          <v-col cols="6" sm="3">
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
          class="pa-3.5 mb-4"
        >
          <div class="d-flex align-center justify-space-between mb-2.5">
            <span class="video-eyebrow text-medium-emphasis">Pipeline Steps</span>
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
              <span class="font-weight-medium text-truncate">{{ stepLabel(stepName) }}</span>
              <span class="ml-2 opacity-80 video-metric-val">
                {{ formatUsd(state.costUsd) }}
              </span>
            </v-chip>
          </div>
        </v-sheet>

        <!-- Description & Tags -->
        <v-sheet
          v-if="video.package"
          color="surface-subtle"
          rounded="lg"
          border
          class="pa-4 mb-4 video-desc-card"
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

        <div class="text-caption text-medium-emphasis">
          Video ID: <code class="text-body-2">{{ video.id }}</code>
        </div>
      </v-expansion-panel-text>
    </v-expansion-panel>
  </v-expansion-panels>
</template>

<style scoped>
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
