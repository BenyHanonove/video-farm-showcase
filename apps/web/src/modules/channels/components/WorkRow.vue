<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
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

const STAGE_META: Record<StageBucket, { label: string; variant: BadgeVariant }> = {
  idea: { label: 'Idea', variant: 'info' },
  script: { label: 'Script', variant: 'secondary' },
  building: { label: 'Building', variant: 'default' },
  review: { label: 'Review', variant: 'warning' },
  publish: { label: 'Publish', variant: 'warning' },
  published: { label: 'Published', variant: 'success' },
  stopped: { label: 'Stopped', variant: 'destructive' },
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
    class="flex cursor-pointer items-center gap-3 p-3 shadow-none transition-colors hover:border-primary"
    @click="openItem"
  >
    <Checkbox
      v-if="selectable"
      :model-value="selected"
      :aria-label="`Select ${item.title}`"
      class="shrink-0"
      @click.stop
      @update:model-value="onToggleSelected"
    />

    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2">
        <span class="truncate text-base font-medium text-foreground">
          {{ item.title }}
        </span>
        <span v-if="channelName" class="text-xs text-muted-foreground">
          {{ channelName }}
        </span>
      </div>
      <div class="mt-1 truncate text-sm text-muted-foreground">
        {{ subtitle }}
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <Badge :variant="stageMeta.variant">
        {{ stageMeta.label }}
      </Badge>
      <Button
        type="button"
        :variant="item.nextAction ? 'secondary' : 'ghost'"
        size="sm"
        @click.stop="openItem"
      >
        {{ actionLabel }}
      </Button>
    </div>
  </Card>
</template>
