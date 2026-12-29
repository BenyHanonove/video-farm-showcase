<script setup lang="ts">
import { computed, type Component } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  FileText,
  Lightbulb,
  Play,
  Upload,
} from 'lucide-vue-next'
import { Badge, type BadgeVariants } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { Checkbox } from '@ui/checkbox'
import { ACTION_LABELS, bucketOf, type IWorkItem, type StageBucket } from '@channels/utils/workflow.util'

const props = withDefaults(
  defineProps<{
    item: IWorkItem
    selectable?: boolean
    selected?: boolean
    channelName?: string
  }>(),
  {
    selectable: false,
    selected: false,
    channelName: undefined,
  },
)

const emit = defineEmits<{
  'update:selected': [value: boolean]
}>()

const router = useRouter()

type BadgeVariant = NonNullable<BadgeVariants['variant']>

interface StageMeta {
  label: string
  variant: BadgeVariant
  icon: Component
  accentVar: string
  iconClass: string
  tileClass: string
}

const STAGE_META: Record<StageBucket, StageMeta> = {
  idea: {
    label: 'Idea',
    variant: 'info',
    icon: Lightbulb,
    accentVar: 'var(--info)',
    iconClass: 'text-info-text',
    tileClass: 'bg-info/12 border-info/25',
  },
  script: {
    label: 'Script',
    variant: 'secondary',
    icon: FileText,
    accentVar: 'var(--secondary)',
    iconClass: 'text-secondary',
    tileClass: 'bg-secondary/12 border-secondary/25',
  },
  building: {
    label: 'Building',
    variant: 'default',
    icon: Clapperboard,
    accentVar: 'var(--primary)',
    iconClass: 'text-primary',
    tileClass: 'bg-primary/12 border-primary/25',
  },
  review: {
    label: 'Review',
    variant: 'warning',
    icon: Play,
    accentVar: 'var(--warning)',
    iconClass: 'text-warning-text',
    tileClass: 'bg-warning/14 border-warning/25',
  },
  publish: {
    label: 'Publish',
    variant: 'warning',
    icon: Upload,
    accentVar: 'var(--accent)',
    iconClass: 'text-accent',
    tileClass: 'bg-accent/12 border-accent/25',
  },
  published: {
    label: 'Published',
    variant: 'success',
    icon: CheckCircle2,
    accentVar: 'var(--success)',
    iconClass: 'text-success-text',
    tileClass: 'bg-success/12 border-success/25',
  },
  stopped: {
    label: 'Stopped',
    variant: 'destructive',
    icon: AlertTriangle,
    accentVar: 'var(--destructive)',
    iconClass: 'text-destructive-text',
    tileClass: 'bg-destructive/12 border-destructive/25',
  },
}

const bucket = computed(() => bucketOf(props.item))
const stageMeta = computed(() => STAGE_META[bucket.value])
const actionLabel = computed(() => (props.item.nextAction ? ACTION_LABELS[props.item.nextAction] : 'Open'))
const subtitle = computed(() => props.item.summary || props.item.now)

const openItem = () => {
  if (props.item.kind === 'idea') {
    router.push({
      name: 'idea',
      params: { id: props.item.channelId, pitchId: props.item.id },
    })
  } else {
    router.push({
      name: 'video',
      params: { id: props.item.channelId, videoId: props.item.id },
    })
  }
}

const onToggleSelected = (value: boolean | 'indeterminate') => {
  emit('update:selected', value === true)
}
</script>

<template>
  <Card
    :data-work-key="item.key"
    class="group relative flex cursor-pointer flex-col gap-3 overflow-hidden p-3.5 pl-4 shadow-none transition-colors hover:border-primary/60 sm:flex-row sm:items-center sm:gap-4 sm:p-4 sm:pl-5"
    @click="openItem"
  >
    <span
      class="absolute inset-y-0 left-0 w-1"
      :style="{ backgroundColor: stageMeta.accentVar }"
      aria-hidden="true"
    />

    <div class="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-3.5">
      <Checkbox
        v-if="selectable"
        :model-value="selected"
        :aria-label="`Select ${item.title}`"
        class="mt-1 shrink-0 sm:mt-0"
        @click.stop
        @update:model-value="onToggleSelected"
      />

      <div
        class="hidden h-12 w-12 shrink-0 items-center justify-center rounded-lg border sm:flex"
        :class="stageMeta.tileClass"
        aria-hidden="true"
      >
        <component :is="stageMeta.icon" class="size-5" :class="stageMeta.iconClass" />
      </div>

      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <Badge :variant="stageMeta.variant">
            {{ stageMeta.label }}
          </Badge>
          <span
            v-if="channelName"
            class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            <span class="size-1.5 rounded-full bg-primary/70" aria-hidden="true" />
            {{ channelName }}
          </span>
        </div>
        <div class="mt-1.5 truncate text-sm font-semibold text-foreground transition-colors group-hover:text-primary sm:text-base">
          {{ item.title }}
        </div>
        <div class="mt-0.5 line-clamp-2 text-xs text-muted-foreground sm:text-sm">
          {{ subtitle }}
        </div>
      </div>
    </div>

    <div class="flex shrink-0 items-center justify-end gap-2 border-t border-border pt-2.5 sm:border-t-0 sm:pt-0">
      <Button
        type="button"
        :variant="item.nextAction ? 'secondary' : 'ghost'"
        size="sm"
        class="gap-1.5 whitespace-nowrap"
        @click.stop="openItem"
      >
        {{ actionLabel }}
        <ArrowRight class="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  </Card>
</template>
