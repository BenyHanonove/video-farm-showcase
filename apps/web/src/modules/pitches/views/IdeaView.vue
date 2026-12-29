<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CheckCircle2, Loader2, Pencil, XCircle } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { Input } from '@ui/input'
import { Progress } from '@ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/select'
import { Tabs, TabsList, TabsTrigger } from '@ui/tabs'
import StageHeader from '@channels/components/StageHeader.vue'
import { ideaItem } from '@channels/utils/workflow.util'
import PitchEditorDialog from '@pitches/components/PitchEditorDialog.vue'
import { PitchesStore } from '@pitches/composables/pitches.store'
import type { IVisuals } from '@pitches/types/IPitch.types'
import { productionProvider } from '@production/providers/production.provider'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { usePolling } from '@shared/composables/usePolling.composable'

const route = useRoute()
const router = useRouter()
const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const channelId = computed(() => String(route.params.id ?? ''))
const pitchId = computed(() => String(route.params.pitchId ?? ''))

const loaded = ref(false)
const notFound = ref(false)
const hadPitch = ref(false)
const editorOpen = ref(false)
const commentText = ref('')
const reason = ref('')
const busy = ref(false)
const visuals = ref<IVisuals>('images')
const activeControlTab = ref<'revise' | 'note'>('revise')

const visualsOptions: { value: IVisuals; label: string }[] = [
  { value: 'images', label: 'Images' },
  { value: 'mixed', label: 'Mixed' },
  { value: 'clips', label: 'Clips' },
]

const revisionQuickPrompts = [
  { label: 'Sharper hook', prompt: 'Make the hook punchier and shorter' },
  { label: 'More suspense', prompt: 'Heighten the tension and pacing in the story' },
  { label: 'Shift angle', prompt: 'Try a fresh storytelling angle on this topic' },
]

const pitch = computed(() => {
  if (notFound.value) return null
  return pitchesStore.selectedPitch?.id === pitchId.value ? pitchesStore.selectedPitch : null
})

const item = computed(() => (pitch.value ? ideaItem(pitch.value) : null))

const canDecide = computed(() => pitch.value?.status === 'pending_review')
const canEdit = computed(
  () => pitch.value?.status === 'pending_review' || pitch.value?.status === 'revising',
)
const isWorking = computed(
  () => pitch.value?.status === 'generating' || pitch.value?.status === 'revising',
)
const isApproved = computed(() => pitch.value?.status === 'approved')

const workingPolling = usePolling(async () => {
  const id = pitch.value?.id
  if (!id) return false
  const next = await pitchesStore.refreshPitch(id)
  return !next || next.status === 'generating' || next.status === 'revising'
})

const buildPolling = usePolling(async () => {
  const current = pitch.value
  if (!current || current.status !== 'approved') return false
  const res = await productionProvider.listVideos({ channelId: current.channelId })
  const match = res.success && res.data ? res.data.items.find((v) => v.pitchId === current.id) : undefined
  if (match) {
    await router.replace({
      name: 'video',
      params: { id: current.channelId, videoId: match.id },
    })
    return false
  }
  return true
})

watch(
  isWorking,
  (run) => (run ? workingPolling.start() : workingPolling.stop()),
  { immediate: true },
)

watch(
  isApproved,
  (run) => (run ? buildPolling.start() : buildPolling.stop()),
  { immediate: true },
)

const load = async () => {
  loaded.value = false
  notFound.value = false
  hadPitch.value = false
  commentText.value = ''
  reason.value = ''
  visuals.value = 'images'
  editorOpen.value = false
  activeControlTab.value = 'revise'
  const pId = pitchId.value
  const fetched = await pitchesStore.fetchPitch(pId)
  if (pId !== pitchId.value) return
  loaded.value = true
  if (!fetched) {
    notFound.value = true
    return
  }
  hadPitch.value = true
  if (route.query.edit === '1' && (fetched.status === 'pending_review' || fetched.status === 'revising')) {
    editorOpen.value = true
  }
}

watch(
  pitchId,
  (next) => {
    if (next) void load()
  },
  { immediate: true },
)

watch(
  () => pitchesStore.selectedPitch,
  (next) => {
    if (route.name === 'idea' && loaded.value && !notFound.value && hadPitch.value && !next) {
      void router.replace({ name: 'channel-detail', params: { id: channelId.value } })
    }
  },
)

const setActiveControlTab = (value: unknown) => {
  if (value === 'revise' || value === 'note') {
    activeControlTab.value = value
  }
}

const setVisuals = (value: string | number) => {
  const option = visualsOptions.find((o) => o.value === value)
  if (option) visuals.value = option.value
}

const applyQuickPrompt = (prompt: string) => {
  commentText.value = prompt
}

const handleApprove = async () => {
  if (!pitch.value || busy.value) return
  busy.value = true
  const ok = await pitchesStore.approvePitch(
    pitch.value.id,
    pitch.value.timestamp,
    reason.value,
    visuals.value,
  )
  busy.value = false
  if (ok) {
    snackbar.success('Pitch approved — video production queued')
    reason.value = ''
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}

const handleReject = async () => {
  if (!pitch.value || busy.value) return
  busy.value = true
  const ok = await pitchesStore.rejectPitch(pitch.value.id, pitch.value.timestamp, reason.value)
  busy.value = false
  if (ok) {
    snackbar.info('Pitch rejected')
    reason.value = ''
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}

const handleComment = async () => {
  if (!pitch.value || !commentText.value.trim() || busy.value) return
  busy.value = true
  const ok = await pitchesStore.commentPitch(
    pitch.value.id,
    commentText.value.trim(),
    pitch.value.timestamp,
  )
  busy.value = false
  if (ok) {
    snackbar.success('Revision comment submitted')
    commentText.value = ''
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}
</script>

<template>
  <div class="idea-view p-4 md:p-6">
    <Progress
      v-if="!loaded || pitchesStore.loadingDetail || isWorking"
      class="mb-4"
    />

    <Card v-if="loaded && (notFound || !pitch)" class="p-6">
      <h1 class="mb-2 text-lg font-bold">Not found</h1>
      <p class="text-sm text-muted-foreground">
        This idea could not be found.
      </p>
    </Card>

    <template v-else-if="pitch && item">
      <StageHeader :item="item">
        <template v-if="canEdit" #actions>
          <Button type="button" variant="outline" @click="editorOpen = true">
            <Pencil class="size-4" />
            Edit
          </Button>
        </template>
      </StageHeader>

      <Alert v-if="pitch.failure" variant="destructive" class="mb-4">
        <AlertDescription>
          Failed at {{ pitch.failure.step }}: {{ pitch.failure.message }}
        </AlertDescription>
      </Alert>

      <!-- Balanced 2-Column Masonry: (Thumbnail + Story) | (Hook + Angle + Ending) -->
      <div
        v-if="pitch.conceptThumbUrl || pitch.brief"
        class="pitch-grid mb-4"
        :class="{ 'pitch-grid--no-thumb': !pitch.conceptThumbUrl }"
      >
        <!-- Left Column -->
        <div class="flex min-w-0 flex-col gap-4">
          <div
            v-if="pitch.conceptThumbUrl"
            class="overflow-hidden rounded-lg border bg-background"
          >
            <img
              :src="pitch.conceptThumbUrl"
              :alt="pitch.title"
              class="aspect-video w-full object-cover"
            />
          </div>

          <div
            v-if="!pitch.conceptThumbUrl && pitch.brief"
            class="pitch-hook-card rounded-lg border p-4"
          >
            <div class="pitch-eyebrow mb-2 text-primary">Hook</div>
            <div class="pitch-hook-text text-base font-medium">
              {{ pitch.brief.hook }}
            </div>
          </div>

          <div
            v-if="pitch.brief"
            class="flex-1 rounded-lg border bg-surface-subtle p-4"
          >
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="pitch-eyebrow text-muted-foreground">Story</span>
              <span class="text-xs text-muted-foreground">Setup &amp; Escalation</span>
            </div>
            <div class="pitch-body-text text-sm">{{ pitch.brief.story }}</div>
          </div>
        </div>

        <!-- Right Column -->
        <div v-if="pitch.brief" class="flex min-w-0 flex-col gap-4">
          <div
            v-if="pitch.conceptThumbUrl"
            class="pitch-hook-card rounded-lg border p-4"
          >
            <div class="pitch-eyebrow mb-2 text-primary">Hook</div>
            <div class="pitch-hook-text text-base font-medium">
              {{ pitch.brief.hook }}
            </div>
          </div>

          <div class="rounded-lg border bg-surface-subtle p-4">
            <div class="pitch-eyebrow mb-2 text-muted-foreground">Angle</div>
            <div class="pitch-body-text text-sm">{{ pitch.brief.angle }}</div>
          </div>

          <div class="pitch-ending-card flex-1 rounded-lg border p-4">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="pitch-eyebrow text-warning">Ending</span>
              <span class="text-xs text-muted-foreground">Payoff</span>
            </div>
            <div class="pitch-body-text text-sm">{{ pitch.brief.ending }}</div>
          </div>
        </div>
      </div>

      <!-- Compact Tabbed Controls: AI Revision & Decision Note -->
      <template v-if="canDecide">
        <div class="mb-4 rounded-lg border bg-surface-subtle p-4">
          <div class="@container mb-3 flex flex-wrap items-center justify-between gap-3">
            <div class="w-full @sm:hidden">
              <Select :model-value="activeControlTab" @update:model-value="setActiveControlTab">
                <SelectTrigger class="w-full" aria-label="Action mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="revise">Request AI Revision</SelectItem>
                  <SelectItem value="note">Decision Note</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Tabs
              :model-value="activeControlTab"
              class="hidden @sm:flex"
              @update:model-value="setActiveControlTab"
            >
              <TabsList>
                <TabsTrigger value="revise">Request AI Revision</TabsTrigger>
                <TabsTrigger value="note" class="gap-1.5">
                  <span>Decision Note</span>
                  <span
                    v-if="reason.trim()"
                    class="size-2 rounded-full bg-primary"
                    aria-label="Decision note entered"
                  />
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <span class="text-xs text-muted-foreground">
              {{
                activeControlTab === 'revise'
                  ? 'Refine hook, story, or angle'
                  : 'Optional note saved with Approve or Reject'
              }}
            </span>
          </div>

          <div v-if="activeControlTab === 'revise'" class="flex flex-col gap-3">
            <div class="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
              <Input
                v-model="commentText"
                placeholder="Ask to sharpen the hook, adjust pacing, or change the angle..."
                class="flex-1"
                @keyup.enter="handleComment"
              />
              <Button
                type="button"
                variant="secondary"
                class="h-10 px-5"
                :disabled="busy || !commentText.trim()"
                @click="handleComment"
              >
                <Loader2 v-if="busy" class="size-4 animate-spin" />
                Revise
              </Button>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="mr-1 text-xs text-muted-foreground">Quick prompts:</span>
              <Button
                v-for="promptItem in revisionQuickPrompts"
                :key="promptItem.label"
                type="button"
                variant="outline"
                size="sm"
                class="h-7 rounded-full px-3 text-xs"
                @click="applyQuickPrompt(promptItem.prompt)"
              >
                {{ promptItem.label }}
              </Button>
            </div>
          </div>

          <div v-else>
            <Input
              v-model="reason"
              placeholder="Optional note for this decision..."
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2">
          <div class="mr-auto flex flex-col items-start gap-1">
            <Tabs :model-value="visuals" @update:model-value="setVisuals">
              <TabsList aria-label="What the video shows">
                <TabsTrigger
                  v-for="option in visualsOptions"
                  :key="option.value"
                  :value="option.value"
                  :disabled="busy"
                >
                  {{ option.label }}
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <span v-if="visuals !== 'images'" class="text-xs text-muted-foreground">
              Clips cost more. Uses the video model from Settings.
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            class="h-[38px] border-destructive/30 bg-destructive/10 px-4 text-destructive hover:bg-destructive/20 hover:text-destructive"
            :disabled="busy"
            @click="handleReject"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <XCircle v-else class="size-4" />
            Reject
          </Button>
          <Button
            type="button"
            class="h-[38px] bg-success px-5 text-success-foreground hover:bg-success/90"
            :disabled="busy"
            @click="handleApprove"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <CheckCircle2 v-else class="size-4" />
            Approve
          </Button>
        </div>
      </template>

      <PitchEditorDialog v-model="editorOpen" :pitch="pitch" />
    </template>
  </div>
</template>

<style scoped>
.pitch-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}

@media (min-width: 960px) {
  .pitch-grid {
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    align-items: stretch;
  }

  .pitch-grid--no-thumb {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.pitch-eyebrow {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.pitch-hook-card {
  background-color: color-mix(in srgb, var(--primary) 7%, var(--surface-subtle));
  border-left: 3px solid var(--primary);
}

.pitch-hook-text {
  line-height: 1.55;
}

.pitch-body-text {
  line-height: 1.65;
}

.pitch-ending-card {
  background-color: color-mix(in srgb, var(--warning) 6%, var(--surface-subtle));
  border-left: 3px solid var(--warning);
}
</style>
