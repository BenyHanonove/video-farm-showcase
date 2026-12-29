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
  <div class="d-flex flex-wrap align-center ga-2 mb-4" role="tablist" aria-label="Filter by stage">
    <v-chip
      v-for="chip in STAGE_CHIPS"
      :key="chip.key"
      :data-stage-chip="chip.key"
      role="tab"
      :aria-selected="selected === chip.key"
      :color="selected === chip.key ? 'primary' : undefined"
      :variant="selected === chip.key ? 'flat' : 'tonal'"
      size="small"
      class="font-weight-medium"
      @click="selected = chip.key"
    >
      {{ chip.label }}
      <span class="ml-1 opacity-75">{{ counts[chip.key] }}</span>
    </v-chip>
  </div>
</template>
