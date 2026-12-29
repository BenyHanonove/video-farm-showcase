<script setup lang="ts">
import { computed } from 'vue'
import type { IWorkItem, Stage } from '@channels/utils/workflow.util'

const props = defineProps<{
  item: IWorkItem
  channelName: string
}>()

const STAGES: { key: Exclude<Stage, 'published'>; label: string }[] = [
  { key: 'idea', label: 'Idea' },
  { key: 'script', label: 'Script' },
  { key: 'building', label: 'Building' },
  { key: 'review', label: 'Review' },
  { key: 'publish', label: 'Publish' },
]

const currentIndex = computed(() =>
  props.item.stage === 'published'
    ? STAGES.length
    : STAGES.findIndex((s) => s.key === props.item.stage),
)

const stageState = (index: number): 'done' | 'current' | 'error' | 'upcoming' => {
  if (props.item.stage === 'published' || index < currentIndex.value) return 'done'
  if (index === currentIndex.value) return props.item.stopped ? 'error' : 'current'
  return 'upcoming'
}

const stageMarker = (state: 'done' | 'current' | 'error' | 'upcoming'): string => {
  if (state === 'done') return '✓'
  if (state === 'current' || state === 'error') return '●'
  return '○'
}
</script>

<template>
  <header class="stage-header mb-6">
    <RouterLink
      :to="{ name: 'channel-detail', params: { id: item.channelId } }"
      class="stage-back text-body-2 text-medium-emphasis text-decoration-none d-inline-flex align-center ga-1 mb-3"
    >
      <v-icon icon="mdi-arrow-left" size="18" />
      <span>{{ channelName || 'Channel' }}</span>
    </RouterLink>

    <div class="d-flex flex-wrap align-start justify-space-between ga-4">
      <div class="min-w-0 flex-grow-1">
        <h1 class="text-h5 font-weight-bold text-high-emphasis stage-title">
          {{ item.title }}
        </h1>

        <nav class="stage-line d-flex flex-wrap align-center ga-2 mt-3" aria-label="Progress">
          <template v-for="(stage, idx) in STAGES" :key="stage.key">
            <span v-if="idx > 0" class="text-medium-emphasis" aria-hidden="true">─</span>
            <span
              class="d-inline-flex align-center ga-1 text-body-2"
              :data-stage="stage.key"
              :data-state="stageState(idx)"
              :class="{
                'text-success font-weight-medium': stageState(idx) === 'done',
                'text-primary font-weight-bold': stageState(idx) === 'current',
                'text-error font-weight-bold': stageState(idx) === 'error',
                'text-medium-emphasis': stageState(idx) === 'upcoming',
              }"
            >
              <span aria-hidden="true">{{ stageMarker(stageState(idx)) }}</span>
              <span>{{ stage.label }}</span>
            </span>
          </template>
        </nav>

        <p class="text-body-2 text-high-emphasis mt-3 mb-0">
          <span class="font-weight-medium">Now:</span> {{ item.now }}
        </p>
      </div>

      <div v-if="$slots.actions" class="d-flex flex-wrap align-center ga-2 flex-shrink-0">
        <slot name="actions" />
      </div>
    </div>
  </header>
</template>

<style scoped>
.stage-title {
  line-height: 1.3;
  word-break: break-word;
}

.stage-back:hover {
  text-decoration: underline !important;
}
</style>
