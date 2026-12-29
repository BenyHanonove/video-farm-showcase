<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { type LocationQueryValue, useRoute, useRouter } from 'vue-router'
import { Loader2 } from 'lucide-vue-next'
import { Alert } from '@ui/alert'
import { Button } from '@ui/button'
import { Skeleton } from '@ui/skeleton'
import StageBar, { type StageFilter } from '@channels/components/StageBar.vue'
import WorkRow from '@channels/components/WorkRow.vue'
import { WorkStore } from '@channels/composables/work.store'
import type { IChannel } from '@channels/types/IChannel.types'
import { bucketOf, type IWorkItem, type StageBucket } from '@channels/utils/workflow.util'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { usePolling } from '@shared/composables/usePolling.composable'

const props = defineProps<{
  channel: IChannel
}>()

const route = useRoute()
const router = useRouter()
const workStore = WorkStore()
const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const VALID_STAGES = new Set<StageBucket>([
  'idea',
  'script',
  'building',
  'review',
  'publish',
  'published',
  'stopped',
])

const parseStage = (raw: LocationQueryValue | LocationQueryValue[] | undefined): StageFilter => {
  const value = typeof raw === 'string' ? raw : ''
  return VALID_STAGES.has(value as StageBucket) ? (value as StageBucket) : 'all'
}

const activeStage = computed<StageFilter>({
  get: () => parseStage(route.query.stage),
  set: (next) => {
    selectedIds.value = []
    router.replace({
      query: {
        ...route.query,
        stage: next === 'all' ? undefined : next,
      },
    })
  },
})

const selectedIds = ref<string[]>([])
const batchSubmitting = ref(false)

const pendingReviewIdeaIds = computed(() => {
  const ids = new Set<string>()
  for (const pitch of workStore.channelPitches) {
    if (pitch.status === 'pending_review') ids.add(pitch.id)
  }
  return ids
})

const filteredItems = computed(() => {
  if (activeStage.value === 'all') return workStore.channelItems
  return workStore.channelItems.filter((item) => bucketOf(item) === activeStage.value)
})

const isSelectable = (item: IWorkItem): boolean =>
  activeStage.value === 'idea' && item.kind === 'idea' && pendingReviewIdeaIds.value.has(item.id)

const toggleSelected = (id: string, checked: boolean) => {
  if (checked) {
    if (!selectedIds.value.includes(id)) {
      selectedIds.value = [...selectedIds.value, id]
    }
  } else {
    selectedIds.value = selectedIds.value.filter((item) => item !== id)
  }
}

const shouldPoll = (items: IWorkItem[]): boolean =>
  items.some((item) => item.nextAction === null && !item.stopped && item.stage !== 'published')

const poller = usePolling(async () => {
  await workStore.loadChannel(props.channel.id)
  return shouldPoll(workStore.channelItems)
}, 4000)

const load = async () => {
  await workStore.loadChannel(props.channel.id)
  if (shouldPoll(workStore.channelItems)) {
    poller.start()
  } else {
    poller.stop()
  }
}

const goToSetup = () => {
  router.push({ query: { ...route.query, tab: 'setup', stage: undefined } })
}

const runBatch = async (action: 'approve' | 'reject') => {
  if (selectedIds.value.length === 0) return
  batchSubmitting.value = true
  const payload = action === 'approve' ? { approve: [...selectedIds.value] } : { reject: [...selectedIds.value] }
  const res = await pitchesStore.batchPitches(payload)
  batchSubmitting.value = false

  if (res) {
    const failed = res.filter((r) => !r.ok)
    if (failed.length > 0) {
      const succeeded = res.length - failed.length
      snackbar.error(
        succeeded > 0
          ? `${succeeded} updated, ${failed.length} failed`
          : `Failed to ${action} selected ideas`,
      )
    } else {
      snackbar.success(action === 'approve' ? 'Selected ideas approved' : 'Selected ideas rejected')
    }
    selectedIds.value = []
    await load()
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}

watch(pendingReviewIdeaIds, (ids) => {
  const next = selectedIds.value.filter((id) => ids.has(id))
  if (next.length !== selectedIds.value.length) {
    selectedIds.value = next
  }
})

watch(
  () => workStore.channelItems,
  (items) => {
    if (shouldPoll(items)) poller.start()
    else poller.stop()
  },
)

watch(
  () => props.channel.id,
  () => {
    selectedIds.value = []
    load()
  },
)

onMounted(load)
</script>

<template>
  <div>
    <Alert v-if="channel.bibleStatus !== 'approved'" variant="info" class="mb-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span>Next: finish the channel setup</span>
        <Button type="button" size="sm" @click="goToSetup">Go to setup</Button>
      </div>
    </Alert>

    <Alert v-if="workStore.error" variant="destructive" class="mb-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span>{{ workStore.error }}</span>
        <Button type="button" variant="outline" size="sm" @click="load">Retry</Button>
      </div>
    </Alert>

    <StageBar v-model="activeStage" :items="workStore.channelItems" />

    <div
      v-if="activeStage === 'idea' && selectedIds.length > 0"
      class="mb-3 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/60 p-2"
    >
      <span class="mr-2 text-sm font-medium">{{ selectedIds.length }} selected</span>
      <Button
        type="button"
        size="sm"
        class="bg-success text-success-foreground hover:bg-success/90"
        :disabled="batchSubmitting"
        @click="runBatch('approve')"
      >
        <Loader2 v-if="batchSubmitting" class="size-3.5 animate-spin" />
        Approve selected
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
        :disabled="batchSubmitting"
        @click="runBatch('reject')"
      >
        <Loader2 v-if="batchSubmitting" class="size-3.5 animate-spin" />
        Reject selected
      </Button>
      <Button type="button" variant="ghost" size="sm" @click="selectedIds = []">Clear</Button>
    </div>

    <div v-if="workStore.loading && workStore.channelItems.length === 0" class="flex flex-col gap-2">
      <Skeleton v-for="n in 3" :key="n" class="h-16 w-full rounded-lg" />
    </div>

    <div
      v-else-if="!workStore.error && filteredItems.length === 0"
      class="py-8 text-center text-sm text-muted-foreground"
    >
      No items in this stage yet.
    </div>

    <div v-else class="flex flex-col gap-2">
      <WorkRow
        v-for="item in filteredItems"
        :key="item.key"
        :item="item"
        :selectable="isSelectable(item)"
        :selected="selectedIds.includes(item.id)"
        @update:selected="(checked) => toggleSelected(item.id, checked)"
      />
    </div>
  </div>
</template>
