<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeft } from 'lucide-vue-next'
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
      class="stage-back mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground no-underline hover:underline"
    >
      <ArrowLeft class="size-[18px]" />
      <span>{{ channelName || 'Channel' }}</span>
    </RouterLink>

    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0 flex-1">
        <h1 class="stage-title text-2xl font-bold text-foreground">
          {{ item.title }}
        </h1>

        <nav class="stage-line mt-3 flex flex-wrap items-center gap-2" aria-label="Progress">
          <template v-for="(stage, idx) in STAGES" :key="stage.key">
            <span v-if="idx > 0" class="text-muted-foreground" aria-hidden="true">─</span>
            <span
              class="inline-flex items-center gap-1 text-sm"
              :data-stage="stage.key"
              :data-state="stageState(idx)"
              :class="{
                'font-medium text-success': stageState(idx) === 'done',
                'font-bold text-primary': stageState(idx) === 'current',
                'font-bold text-destructive': stageState(idx) === 'error',
                'text-muted-foreground': stageState(idx) === 'upcoming',
              }"
            >
              <span aria-hidden="true">{{ stageMarker(stageState(idx)) }}</span>
              <span>{{ stage.label }}</span>
            </span>
          </template>
        </nav>

        <p class="mt-3 mb-0 text-sm text-foreground">
          <span class="font-medium">Now:</span> {{ item.now }}
        </p>
      </div>

      <div v-if="$slots.actions" class="flex shrink-0 flex-wrap items-center gap-2">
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
</style>
