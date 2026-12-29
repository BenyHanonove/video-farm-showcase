<script setup lang="ts">
import { computed } from 'vue'
import { Copy } from 'lucide-vue-next'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@ui/accordion'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Separator } from '@ui/separator'
import { stepLabel } from '@channels/utils/workflow.util'
import type { IVideo } from '@production/types/IProduction.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { formatDuration, formatUsd } from '@shared/utils/formatters.util'

const props = defineProps<{
  video: IVideo
}>()

const snackbar = SnackbarStore()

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
  <Accordion type="single" collapsible default-value="details" class="mt-4">
    <AccordionItem value="details" class="rounded-xl border bg-card px-4 text-card-foreground shadow-sm">
      <AccordionTrigger class="hover:no-underline">
        <div class="flex w-full flex-wrap items-center justify-between gap-2 pr-2">
          <span class="text-sm font-bold">Details</span>
          <span class="video-metric-val text-xs font-normal text-muted-foreground">
            {{ summaryParts.join(' · ') }}
          </span>
        </div>
      </AccordionTrigger>
      <AccordionContent class="pt-1">
        <!-- Compact Metrics Grid -->
        <div class="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div class="h-full rounded-lg border bg-surface-subtle p-3">
            <div class="text-xs text-muted-foreground">Total Cost</div>
            <div class="video-metric-val mt-0.5 text-lg font-bold">
              {{ formatUsd(video.totalCostUsd) }}
            </div>
          </div>
          <div class="h-full rounded-lg border bg-surface-subtle p-3">
            <div class="text-xs text-muted-foreground">Duration</div>
            <div class="video-metric-val mt-0.5 text-lg font-bold">
              {{ formatDuration(video.durationSec) }}
            </div>
          </div>
          <div class="h-full rounded-lg border bg-surface-subtle p-3">
            <div class="text-xs text-muted-foreground">Scenes</div>
            <div class="video-metric-val mt-0.5 text-lg font-bold">
              {{ video.sceneCount ?? '—' }}
            </div>
          </div>
          <div class="h-full rounded-lg border bg-surface-subtle p-3">
            <div class="text-xs text-muted-foreground">Attempt</div>
            <div class="video-metric-val mt-0.5 text-lg font-bold">
              {{ video.attempt ?? 1 }}
            </div>
          </div>
        </div>

        <!-- Pipeline Steps -->
        <div
          v-if="orderedSteps.length"
          class="mb-4 rounded-lg border bg-surface-subtle p-3.5"
        >
          <div class="mb-2.5 flex items-center justify-between">
            <span class="video-eyebrow text-muted-foreground">Pipeline Steps</span>
          </div>
          <div class="video-steps-grid">
            <Badge
              v-for="[stepName, state] in orderedSteps"
              :key="stepName"
              :variant="
                state.status === 'done'
                  ? 'success'
                  : state.status === 'failed'
                    ? 'destructive'
                    : 'secondary'
              "
              class="w-full justify-between px-2.5 py-1"
            >
              <span class="truncate font-medium">{{ stepLabel(stepName) }}</span>
              <span class="video-metric-val ml-2 opacity-80">
                {{ formatUsd(state.costUsd) }}
              </span>
            </Badge>
          </div>
        </div>

        <!-- Description & Tags -->
        <div
          v-if="video.package"
          class="video-desc-card mb-4 rounded-lg border bg-surface-subtle p-4"
        >
          <div class="mb-2 flex items-center justify-between gap-2">
            <span class="video-eyebrow text-primary">Description</span>
            <Button
              v-if="video.package.description"
              type="button"
              variant="ghost"
              size="sm"
              class="h-7 px-2 text-xs text-muted-foreground"
              @click="copyDescription"
            >
              <Copy class="size-3.5" />
              Copy text
            </Button>
          </div>

          <div class="video-desc-text text-sm">{{ video.package.description }}</div>

          <template v-if="video.package.tags?.length">
            <Separator class="my-3" />
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="mr-1 text-xs text-muted-foreground">Tags:</span>
              <Badge
                v-for="tag in video.package.tags"
                :key="tag"
                variant="outline"
                class="opacity-90"
              >
                {{ tag }}
              </Badge>
            </div>
          </template>
        </div>

        <div class="text-xs text-muted-foreground">
          Video ID: <code class="text-sm text-foreground">{{ video.id }}</code>
        </div>
      </AccordionContent>
    </AccordionItem>
  </Accordion>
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

.video-desc-card {
  border-left: 3px solid var(--primary);
}

.video-desc-text {
  line-height: 1.7;
  white-space: pre-line;
}
</style>
