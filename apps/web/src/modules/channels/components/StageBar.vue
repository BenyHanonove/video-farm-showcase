<script setup lang="ts">
import { computed } from 'vue'
import { bucketOf, type IWorkItem, type StageBucket } from '@channels/utils/workflow.util'

export type StageFilter = StageBucket | 'all'

const props = defineProps<{
  items: IWorkItem[]
}>()

const selected = defineModel<StageFilter>({ required: true })

const STAGE_CHIPS: readonly { key: StageFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'idea', label: 'Ideas' },
  { key: 'script', label: 'Script' },
  { key: 'building', label: 'Building' },
  { key: 'review', label: 'Review' },
  { key: 'publish', label: 'Publish' },
  { key: 'published', label: 'Published' },
  { key: 'stopped', label: 'Stopped' },
]

const counts = computed<Record<StageFilter, number>>(() => {
  const map: Record<StageFilter, number> = {
    all: props.items.length,
    idea: 0,
    script: 0,
    building: 0,
    review: 0,
    publish: 0,
    published: 0,
    stopped: 0,
  }
  for (const item of props.items) {
    map[bucketOf(item)] += 1
  }
  return map
})
</script>

<template>
  <div class="mb-4 flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by stage">
    <button
      v-for="chip in STAGE_CHIPS"
      :key="chip.key"
      type="button"
      role="tab"
      :aria-selected="selected === chip.key"
      :data-stage-chip="chip.key"
      :class="[
        'inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors',
        selected === chip.key
          ? 'bg-primary text-primary-foreground shadow-xs'
          : 'bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground',
      ]"
      @click="selected = chip.key"
    >
      <span>{{ chip.label }}</span>
      <span class="opacity-75">{{ counts[chip.key] }}</span>
    </button>
  </div>
</template>
