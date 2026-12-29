<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import StageHeader from '@channels/components/StageHeader.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { ideaItem } from '@channels/utils/workflow.util'
import PitchEditorDialog from '@pitches/components/PitchEditorDialog.vue'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { productionProvider } from '@production/providers/production.provider'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { usePolling } from '@shared/composables/usePolling.composable'

const route = useRoute()
const router = useRouter()
const pitchesStore = PitchesStore()
const channelsStore = ChannelsStore()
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
const activeControlTab = ref<'revise' | 'note'>('revise')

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

const channelName = computed(() => channelsStore.get(channelId.value)?.name ?? '')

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
  editorOpen.value = false
  activeControlTab.value = 'revise'
  const cId = channelId.value
  const pId = pitchId.value
  if (cId && !channelsStore.get(cId)) {
    void channelsStore.fetchChannel(cId)
  }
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

const applyQuickPrompt = (prompt: string) => {
  commentText.value = prompt
}

const handleApprove = async () => {
  if (!pitch.value || busy.value) return
  busy.value = true
  const ok = await pitchesStore.approvePitch(pitch.value.id, pitch.value.timestamp, reason.value)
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
  <div class="idea-view pa-4 pa-md-6">
    <v-progress-linear
      v-if="!loaded || pitchesStore.loadingDetail || isWorking"
      indeterminate
      color="primary"
      class="mb-4"
    />

    <v-card v-if="loaded && (notFound || !pitch)" class="pa-6" border>
      <h1 class="text-h6 font-weight-bold mb-2">Not found</h1>
      <p class="text-body-2 text-medium-emphasis mb-4">
        This idea could not be found.
      </p>
      <RouterLink
        :to="{ name: 'channel-detail', params: { id: channelId } }"
        class="text-primary text-decoration-none d-inline-flex align-center ga-1"
      >
        <v-icon icon="mdi-arrow-left" size="18" />
        <span>Back to {{ channelName || 'channel' }}</span>
      </RouterLink>
    </v-card>

    <template v-else-if="pitch && item">
      <StageHeader :item="item" :channel-name="channelName">
        <template v-if="canEdit" #actions>
          <v-btn
            variant="outlined"
            prepend-icon="mdi-pencil-outline"
            @click="editorOpen = true"
          >
            Edit
          </v-btn>
        </template>
      </StageHeader>

      <v-alert v-if="pitch.failure" type="error" variant="tonal" class="mb-4">
        Failed at {{ pitch.failure.step }}: {{ pitch.failure.message }}
      </v-alert>

      <!-- Balanced 2-Column Masonry: (Thumbnail + Story) | (Hook + Angle + Ending) -->
      <div
        v-if="pitch.conceptThumbUrl || pitch.brief"
        class="pitch-grid mb-4"
        :class="{ 'pitch-grid--no-thumb': !pitch.conceptThumbUrl }"
      >
        <!-- Left Column -->
        <div class="d-flex flex-column ga-4 min-w-0">
          <v-sheet
            v-if="pitch.conceptThumbUrl"
            color="background"
            rounded="lg"
            border
            class="overflow-hidden"
          >
            <v-img
              :src="pitch.conceptThumbUrl"
              :aspect-ratio="16 / 9"
              class="w-100"
            />
          </v-sheet>

          <v-sheet
            v-if="!pitch.conceptThumbUrl && pitch.brief"
            rounded="lg"
            border
            class="pa-4 pitch-hook-card"
          >
            <div class="pitch-eyebrow text-primary mb-2">Hook</div>
            <div class="text-body-1 font-weight-medium pitch-hook-text">
              {{ pitch.brief.hook }}
            </div>
          </v-sheet>

          <v-sheet
            v-if="pitch.brief"
            color="surface-subtle"
            rounded="lg"
            border
            class="pa-4 flex-grow-1"
          >
            <div class="d-flex align-center justify-space-between ga-2 mb-2">
              <span class="pitch-eyebrow text-medium-emphasis">Story</span>
              <span class="text-caption text-medium-emphasis">Setup &amp; Escalation</span>
            </div>
            <div class="text-body-2 pitch-body-text">{{ pitch.brief.story }}</div>
          </v-sheet>
        </div>

        <!-- Right Column -->
        <div v-if="pitch.brief" class="d-flex flex-column ga-4 min-w-0">
          <v-sheet
            v-if="pitch.conceptThumbUrl"
            rounded="lg"
            border
            class="pa-4 pitch-hook-card"
          >
            <div class="pitch-eyebrow text-primary mb-2">Hook</div>
            <div class="text-body-1 font-weight-medium pitch-hook-text">
              {{ pitch.brief.hook }}
            </div>
          </v-sheet>

          <v-sheet color="surface-subtle" rounded="lg" border class="pa-4">
            <div class="pitch-eyebrow text-medium-emphasis mb-2">Angle</div>
            <div class="text-body-2 pitch-body-text">{{ pitch.brief.angle }}</div>
          </v-sheet>

          <v-sheet rounded="lg" border class="pa-4 flex-grow-1 pitch-ending-card">
            <div class="d-flex align-center justify-space-between ga-2 mb-2">
              <span class="pitch-eyebrow text-warning">Ending</span>
              <span class="text-caption text-medium-emphasis">Payoff</span>
            </div>
            <div class="text-body-2 pitch-body-text">{{ pitch.brief.ending }}</div>
          </v-sheet>
        </div>
      </div>

      <!-- Compact Tabbed Controls: AI Revision & Decision Note -->
      <template v-if="canDecide">
        <v-sheet color="surface-subtle" rounded="lg" border class="pa-4 mb-4">
          <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-3">
            <v-btn-toggle
              v-model="activeControlTab"
              mandatory
              rounded="lg"
              color="primary"
              variant="outlined"
              divided
              class="pitch-control-toggle"
            >
              <v-btn value="revise" height="34" class="text-none px-4">
                Request AI Revision
              </v-btn>
              <v-btn value="note" height="34" class="text-none px-4">
                Decision Note
                <v-badge
                  v-if="reason.trim()"
                  dot
                  inline
                  color="primary"
                  class="ml-1"
                />
              </v-btn>
            </v-btn-toggle>
            <span class="text-caption text-medium-emphasis">
              {{
                activeControlTab === 'revise'
                  ? 'Refine hook, story, or angle'
                  : 'Optional note saved with Approve or Reject'
              }}
            </span>
          </div>

          <div v-if="activeControlTab === 'revise'" class="d-flex flex-column ga-3">
            <div class="d-flex flex-column flex-sm-row align-stretch align-sm-center ga-3">
              <v-text-field
                v-model="commentText"
                placeholder="Ask to sharpen the hook, adjust pacing, or change the angle..."
                bg-color="background"
                class="flex-grow-1"
                @keyup.enter="handleComment"
              />
              <v-btn
                color="secondary"
                variant="tonal"
                height="40"
                class="px-5"
                :loading="busy"
                :disabled="!commentText.trim()"
                @click="handleComment"
              >
                Revise
              </v-btn>
            </div>
            <div class="d-flex flex-wrap align-center ga-2">
              <span class="text-caption text-medium-emphasis mr-1">Quick prompts:</span>
              <v-chip
                v-for="promptItem in revisionQuickPrompts"
                :key="promptItem.label"
                :label="false"
                rounded="pill"
                size="small"
                density="comfortable"
                variant="outlined"
                class="cursor-pointer px-3"
                @click="applyQuickPrompt(promptItem.prompt)"
              >
                {{ promptItem.label }}
              </v-chip>
            </div>
          </div>

          <div v-else>
            <v-text-field
              v-model="reason"
              placeholder="Optional note for this decision..."
              bg-color="background"
            />
          </div>
        </v-sheet>

        <div class="d-flex flex-wrap align-center justify-end ga-2">
          <v-btn
            color="error"
            variant="tonal"
            height="38"
            class="px-4"
            prepend-icon="mdi-close-circle-outline"
            :loading="busy"
            @click="handleReject"
          >
            Reject
          </v-btn>
          <v-btn
            color="success"
            variant="flat"
            height="38"
            class="px-5"
            prepend-icon="mdi-check-circle-outline"
            :loading="busy"
            @click="handleApprove"
          >
            Approve
          </v-btn>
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
  background-color: color-mix(
    in srgb,
    rgb(var(--v-theme-primary)) 7%,
    rgb(var(--v-theme-surface-subtle))
  );
  border-left: 3px solid rgb(var(--v-theme-primary)) !important;
}

.pitch-hook-text {
  line-height: 1.55;
}

.pitch-body-text {
  line-height: 1.65;
}

.pitch-ending-card {
  background-color: color-mix(
    in srgb,
    rgb(var(--v-theme-warning)) 6%,
    rgb(var(--v-theme-surface-subtle))
  );
  border-left: 3px solid rgb(var(--v-theme-warning)) !important;
}

.pitch-control-toggle {
  height: auto !important;
}
</style>
