<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import StageHeader from '@channels/components/StageHeader.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { videoItem } from '@channels/utils/workflow.util'
import { PitchesStore } from '@pitches/composables/pitches.store'
import PublishStep from '@production/components/PublishStep.vue'
import RerenderAlert from '@production/components/RerenderAlert.vue'
import ScriptStage from '@production/components/ScriptStage.vue'
import VideoArchiveButton from '@production/components/VideoArchiveButton.vue'
import VideoChatDialog from '@production/components/VideoChatDialog.vue'
import VideoDetails from '@production/components/VideoDetails.vue'
import VideoMedia from '@production/components/VideoMedia.vue'
import { ProductionStore } from '@production/composables/production.store'
import { ScriptStore } from '@production/composables/script.store'
import {
  ACTIVE_VIDEO_STATUSES,
  ARCHIVABLE_VIDEO_STATUSES,
  RESUMABLE_STEPS,
  type ChangeScope,
  type ResumableStep,
} from '@production/types/IProduction.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { usePolling } from '@shared/composables/usePolling.composable'
import { formatDateTime } from '@shared/utils/formatters.util'

const route = useRoute()
const router = useRouter()
const channelsStore = ChannelsStore()
const pitchesStore = PitchesStore()
const productionStore = ProductionStore()
const scriptStore = ScriptStore()
const snackbar = SnackbarStore()

const isLegacyRoute = computed(() => route.name === 'video-legacy')
const videoId = computed(() => String(route.params.videoId ?? route.params.id ?? ''))
const channelId = computed(() =>
  isLegacyRoute.value ? (video.value?.channelId ?? '') : String(route.params.id ?? video.value?.channelId ?? ''),
)

const loaded = ref(false)
const notFound = ref(false)
const chatDialog = ref(false)
const note = ref('')
const changeText = ref('')
const changeScope = ref<ChangeScope>('metadata')
const resumeFrom = ref<ResumableStep | undefined>(undefined)
const busy = ref(false)
const actionsExpanded = ref(false)

const video = computed(() => {
  if (notFound.value) return null
  return productionStore.selectedVideo?.id === videoId.value ? productionStore.selectedVideo : null
})

const pitch = computed(() => {
  const pid = video.value?.pitchId
  if (!pid) return undefined
  return (
    pitchesStore.pitches.find((p) => p.id === pid) ??
    (pitchesStore.selectedPitch?.id === pid ? pitchesStore.selectedPitch : undefined)
  )
})

const item = computed(() => (video.value ? videoItem(video.value, pitch.value) : null))
const channelName = computed(() => channelsStore.get(channelId.value)?.name ?? '')

const isActive = computed(() => Boolean(video.value && ACTIVE_VIDEO_STATUSES.has(video.value.status)))
const canChat = computed(
  () => Boolean(video.value?.package?.videoKey && video.value && ARCHIVABLE_VIDEO_STATUSES.has(video.value.status)),
)
const hasMedia = computed(() => Boolean(video.value?.package?.thumbUrl || video.value?.package?.videoUrl))

const showScriptStage = computed(() => {
  if (!video.value) return false
  if (video.value.status === 'awaiting_script_approval') return true
  return scriptStore.dirty && scriptStore.script?.videoId === video.value.id
})

const poller = usePolling(async () => {
  const id = video.value?.id
  if (!id) return false
  const next = await productionStore.refreshVideo(id)
  return !next || ACTIVE_VIDEO_STATUSES.has(next.status)
}, 6000)

watch(
  isActive,
  (active) => (active ? poller.start() : poller.stop()),
  { immediate: true },
)

const load = async () => {
  loaded.value = false
  notFound.value = false
  const id = videoId.value
  if (!id) {
    loaded.value = true
    notFound.value = true
    return
  }

  const fetched = await productionStore.fetchVideo(id)
  if (id !== videoId.value) return

  if (!fetched) {
    loaded.value = true
    notFound.value = true
    return
  }

  if (isLegacyRoute.value) {
    await router.replace({ name: 'video', params: { id: fetched.channelId, videoId: fetched.id } })
  }

  if (!channelsStore.get(fetched.channelId)) {
    void channelsStore.fetchChannel(fetched.channelId)
  }

  if (!fetched.package?.title && fetched.pitchId && !pitchesStore.pitches.some((p) => p.id === fetched.pitchId)) {
    void pitchesStore.fetchPitch(fetched.pitchId)
  }

  loaded.value = true
}

const refreshCurrent = async () => {
  if (videoId.value) await productionStore.refreshVideo(videoId.value)
}

watch(
  videoId,
  (next) => {
    if (next) void load()
  },
  { immediate: true },
)

const handleApprove = async () => {
  if (!video.value || busy.value) return
  busy.value = true
  const ok = await productionStore.approveVideo(video.value.id, video.value.timestamp, note.value)
  busy.value = false
  if (ok) {
    snackbar.success('Video approved')
    note.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleReject = async () => {
  if (!video.value || busy.value) return
  busy.value = true
  const ok = await productionStore.rejectVideo(video.value.id, video.value.timestamp, note.value)
  busy.value = false
  if (ok) {
    snackbar.info('Video rejected')
    note.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleChanges = async () => {
  if (!video.value || !changeText.value.trim() || busy.value) return
  busy.value = true
  const ok = await productionStore.requestChanges(
    video.value.id,
    changeText.value.trim(),
    changeScope.value,
    video.value.timestamp,
  )
  busy.value = false
  if (ok) {
    snackbar.success('Change request submitted')
    changeText.value = ''
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}

const handleRetry = async () => {
  if (!video.value || busy.value) return
  busy.value = true
  const ok = await productionStore.retryVideo(video.value.id, resumeFrom.value)
  busy.value = false
  if (ok) {
    snackbar.success('Video retry started')
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}
</script>

<template>
  <div class="video-view pa-4 pa-md-6">
    <v-progress-linear
      v-if="!loaded || productionStore.loadingDetail || poller.active.value"
      indeterminate
      color="primary"
      class="mb-4"
    />

    <v-card v-if="loaded && (notFound || !video)" class="pa-6" border>
      <h1 class="text-h6 font-weight-bold mb-2">Not found</h1>
      <p class="text-body-2 text-medium-emphasis mb-4">
        This video could not be found.
      </p>
      <RouterLink
        v-if="channelId"
        :to="{ name: 'channel-detail', params: { id: channelId } }"
        class="text-primary text-decoration-none d-inline-flex align-center ga-1"
      >
        <v-icon icon="mdi-arrow-left" size="18" />
        <span>Back to {{ channelName || 'channel' }}</span>
      </RouterLink>
      <RouterLink
        v-else
        :to="{ name: 'channels-list' }"
        class="text-primary text-decoration-none d-inline-flex align-center ga-1"
      >
        <v-icon icon="mdi-arrow-left" size="18" />
        <span>Back to channels</span>
      </RouterLink>
    </v-card>

    <template v-else-if="video && item">
      <StageHeader :item="item" :channel-name="channelName">
        <template #actions>
          <v-btn
            v-if="canChat"
            size="small"
            variant="text"
            prepend-icon="mdi-chat-outline"
            @click="chatDialog = true"
          >
            Chat
          </v-btn>
          <VideoArchiveButton :video="video" />
        </template>
      </StageHeader>

      <div v-if="isActive" class="text-caption text-medium-emphasis mb-4">
        Last update {{ formatDateTime(video.timestamp) }}
      </div>

      <!-- Script editor (stays mounted while ScriptStore().dirty regardless of status) -->
      <ScriptStage v-if="showScriptStage" :video-id="video.id" @changed="refreshCurrent" />

      <!-- Review stage -->
      <template v-if="video.status === 'awaiting_approval'">
        <RerenderAlert :video="video" @started="poller.start()" />

        <v-row class="mb-4" align="start">
          <v-col cols="12" lg="7">
            <VideoMedia :video="video" hide-actions />
          </v-col>

          <v-col cols="12" lg="5" class="d-flex flex-column ga-3">
            <v-card class="pa-4" border>
              <div class="text-subtitle-2 font-weight-bold mb-3">Decision</div>
              <v-text-field
                v-model="note"
                label="Note (optional)"
                placeholder="Optional note saved with Approve or Reject..."
                density="compact"
                variant="outlined"
                hide-details="auto"
                class="mb-3"
              />
              <div class="d-flex flex-wrap justify-end ga-2">
                <v-btn
                  color="error"
                  variant="tonal"
                  size="small"
                  prepend-icon="mdi-close-circle-outline"
                  :loading="busy"
                  @click="handleReject"
                >
                  Reject
                </v-btn>
                <v-btn
                  color="success"
                  variant="flat"
                  size="small"
                  prepend-icon="mdi-check-circle-outline"
                  :loading="busy"
                  @click="handleApprove"
                >
                  Approve
                </v-btn>
              </div>
            </v-card>

            <v-card class="pa-4" border>
              <div class="text-subtitle-2 font-weight-bold mb-3">Request changes</div>
              <v-select
                v-model="changeScope"
                :items="['metadata', 'thumbnail', 'rebuild']"
                label="Scope"
                density="compact"
                variant="outlined"
                hide-details="auto"
                class="mb-3"
              />
              <v-text-field
                v-model="changeText"
                placeholder="Describe what to change..."
                density="compact"
                variant="outlined"
                hide-details="auto"
                class="mb-3"
                @keyup.enter="handleChanges"
              />
              <v-btn
                color="warning"
                variant="tonal"
                size="small"
                block
                :loading="busy"
                :disabled="!changeText.trim()"
                @click="handleChanges"
              >
                Request changes
              </v-btn>
            </v-card>

            <v-card
              v-if="video.package?.videoUrl || video.drive?.webViewLink"
              border
              class="overflow-hidden"
            >
              <v-btn
                variant="text"
                block
                class="justify-space-between px-4 text-none"
                height="44"
                :append-icon="actionsExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                @click="actionsExpanded = !actionsExpanded"
              >
                <span class="text-subtitle-2 font-weight-bold">Actions</span>
              </v-btn>
              <v-expand-transition>
                <div v-show="actionsExpanded" class="px-4 pb-4 pt-1 d-flex flex-column ga-2">
                  <v-btn
                    v-if="video.package?.videoUrl"
                    :href="video.package.videoUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="outlined"
                    size="small"
                    block
                    prepend-icon="mdi-open-in-new"
                  >
                    Open Video URL
                  </v-btn>
                  <v-btn
                    v-if="video.drive?.webViewLink"
                    :href="video.drive.webViewLink"
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="outlined"
                    size="small"
                    block
                    prepend-icon="mdi-google-drive"
                  >
                    Open in Drive
                  </v-btn>
                </div>
              </v-expand-transition>
            </v-card>
          </v-col>
        </v-row>
      </template>

      <!-- Publish stage -->
      <PublishStep v-else-if="video.status === 'approved'" :video="video" />

      <!-- Published -->
      <v-card v-else-if="video.status === 'published'" class="pa-5" border>
        <div class="text-subtitle-1 font-weight-bold mb-2">Published on YouTube</div>
        <a
          v-if="video.youtubeVideoId"
          :href="`https://youtu.be/${video.youtubeVideoId}`"
          target="_blank"
          rel="noopener noreferrer"
          class="text-primary text-body-1"
        >
          https://youtu.be/{{ video.youtubeVideoId }}
        </a>
      </v-card>

      <!-- Failed -->
      <v-card v-else-if="video.status === 'failed'" class="pa-5" border>
        <v-alert v-if="video.failure" type="error" variant="tonal" class="mb-4">
          Failed at {{ video.failure.step }}: {{ video.failure.message }}
        </v-alert>
        <div class="d-flex flex-column flex-sm-row align-stretch align-sm-center ga-2">
          <v-select
            v-model="resumeFrom"
            :items="[...RESUMABLE_STEPS]"
            label="Resume from step (optional)"
            clearable
            hide-details="auto"
            class="flex-grow-1"
          />
          <v-btn
            color="primary"
            variant="flat"
            height="40"
            prepend-icon="mdi-replay"
            :loading="busy"
            @click="handleRetry"
          >
            Retry
          </v-btn>
        </div>
      </v-card>

      <!-- Rejected -->
      <template v-else-if="video.status === 'rejected' && hasMedia">
        <VideoMedia :video="video" />
      </template>

      <VideoDetails :video="video" />

      <VideoChatDialog v-model="chatDialog" :video="video" />
    </template>
  </div>
</template>
