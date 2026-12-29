<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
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

const STAGE_META: Record<StageBucket, { label: string; color: string }> = {
  idea: { label: 'Idea', color: 'info' },
  script: { label: 'Script', color: 'secondary' },
  building: { label: 'Building', color: 'primary' },
  review: { label: 'Review', color: 'warning' },
  publish: { label: 'Publish', color: 'warning' },
  published: { label: 'Published', color: 'success' },
  stopped: { label: 'Stopped', color: 'error' },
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

const onToggleSelected = (event: Event) => {
  const input = event.target as HTMLInputElement
  emit('update:selected', input.checked)
}
</script>

<template>
  <v-card
    :data-work-key="item.key"
    variant="outlined"
    class="work-row pa-3 d-flex align-center ga-3"
    @click="openItem"
  >
    <input
      v-if="selectable"
      type="checkbox"
      :checked="selected"
      :aria-label="`Select ${item.title}`"
      class="work-row-checkbox flex-shrink-0"
      @click.stop
      @change="onToggleSelected"
    />

    <div class="min-w-0 flex-grow-1">
      <div class="d-flex flex-wrap align-center ga-2">
        <span class="text-body-1 font-weight-medium text-high-emphasis text-truncate">
          {{ item.title }}
        </span>
        <span v-if="channelName" class="text-caption text-medium-emphasis">
          {{ channelName }}
        </span>
      </div>
      <div class="text-body-2 text-medium-emphasis text-truncate mt-1">
        {{ subtitle }}
      </div>
    </div>

    <div class="d-flex align-center ga-2 flex-shrink-0">
      <v-chip :color="stageMeta.color" size="small" variant="tonal" class="font-weight-medium">
        {{ stageMeta.label }}
      </v-chip>
      <v-btn
        :color="item.nextAction ? 'primary' : undefined"
        :variant="item.nextAction ? 'tonal' : 'text'"
        size="small"
        @click.stop="openItem"
      >
        {{ actionLabel }}
      </v-btn>
    </div>
  </v-card>
</template>

<style scoped>
.work-row {
  cursor: pointer;
  transition: border-color 0.15s ease;
}

.work-row:hover {
  border-color: rgb(var(--v-theme-primary));
}

.work-row-checkbox {
  width: 18px;
  height: 18px;
  cursor: pointer;
}
</style>
