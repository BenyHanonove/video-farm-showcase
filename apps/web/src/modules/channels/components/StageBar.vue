<script setup lang="ts">
import { computed } from 'vue'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/select'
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

const VALID_STAGES = new Set<StageFilter>(STAGE_CHIPS.map((c) => c.key))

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

const setSelected = (value: unknown) => {
  if (typeof value === 'string' && VALID_STAGES.has(value as StageFilter)) {
    selected.value = value as StageFilter
  }
}
</script>

<template>
  <div class="@container mb-4">
    <div class="@xl:hidden">
      <Select :model-value="selected" @update:model-value="setSelected">
        <SelectTrigger class="w-full" aria-label="Filter by stage">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="chip in STAGE_CHIPS" :key="chip.key" :value="chip.key">
            <span>{{ chip.label }}</span>
            <span class="ml-1.5 text-muted-foreground">{{ counts[chip.key] }}</span>
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div
      class="hidden items-center gap-2 @xl:flex"
      role="tablist"
      aria-label="Filter by stage"
    >
      <button
        v-for="chip in STAGE_CHIPS"
        :key="chip.key"
        type="button"
        role="tab"
        :aria-selected="selected === chip.key"
        :data-stage-chip="chip.key"
        :class="[
          'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-colors',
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
  </div>
</template>
