<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { AcceptableValue } from 'reka-ui'
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  HardDrive,
  Loader2,
  MessageSquare,
  MoreVertical,
  RotateCcw,
  XCircle,
} from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/dropdown-menu'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Progress } from '@ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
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

const NO_RESUME_STEP = '__none__'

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

const resumeFromValue = computed(() => resumeFrom.value ?? NO_RESUME_STEP)

const setChangeScope = (value: AcceptableValue) => {
  if (value === 'metadata' || value === 'thumbnail' || value === 'rebuild') {
    changeScope.value = value
  }
}

const setResumeFrom = (value: AcceptableValue) => {
  if (typeof value !== 'string') return
  if (value === NO_RESUME_STEP) {
    resumeFrom.value = undefined
    return
  }
  if ((RESUMABLE_STEPS as readonly string[]).includes(value)) {
    resumeFrom.value = value as ResumableStep
  }
}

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
  <div class="video-view p-4 md:p-6">
    <Progress
      v-if="!loaded || productionStore.loadingDetail || poller.active.value"
      data-testid="video-loading-progress"
      class="mb-4"
    />

    <Card v-if="loaded && (notFound || !video)" class="p-6">
      <h1 class="mb-2 text-lg font-bold">Not found</h1>
      <p class="mb-4 text-sm text-muted-foreground">
        This video could not be found.
      </p>
      <RouterLink
        v-if="channelId"
        :to="{ name: 'channel-detail', params: { id: channelId } }"
        class="inline-flex items-center gap-1 text-sm text-primary no-underline hover:underline"
      >
        <ArrowLeft class="size-[18px]" />
        <span>Back to {{ channelName || 'channel' }}</span>
      </RouterLink>
      <RouterLink
        v-else
        :to="{ name: 'channels-list' }"
        class="inline-flex items-center gap-1 text-sm text-primary no-underline hover:underline"
      >
        <ArrowLeft class="size-[18px]" />
        <span>Back to channels</span>
      </RouterLink>
    </Card>

    <template v-else-if="video && item">
      <StageHeader :item="item" :channel-name="channelName">
        <template #actions>
          <Button
            v-if="canChat"
            type="button"
            size="sm"
            variant="ghost"
            @click="chatDialog = true"
          >
            <MessageSquare class="size-4" />
            Chat
          </Button>
          <VideoArchiveButton :video="video" />
        </template>
      </StageHeader>

      <div v-if="isActive" class="mb-4 text-xs text-muted-foreground">
        Last update {{ formatDateTime(video.timestamp) }}
      </div>

      <!-- Script editor (stays mounted while ScriptStore().dirty regardless of status) -->
      <ScriptStage v-if="showScriptStage" :video-id="video.id" @changed="refreshCurrent" />

      <!-- Review stage -->
      <template v-if="video.status === 'awaiting_approval'">
        <RerenderAlert :video="video" @started="poller.start()" />

        <div class="mb-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div class="lg:col-span-7">
            <VideoMedia :video="video" hide-actions />
          </div>

          <div class="flex flex-col gap-3 lg:col-span-5">
            <Card class="p-4">
              <div class="mb-3 flex items-center justify-between">
                <div class="text-sm font-bold">Decision</div>
                <DropdownMenu v-if="video.package?.videoUrl || video.drive?.webViewLink">
                  <DropdownMenuTrigger as-child>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="size-7"
                      aria-label="More actions"
                    >
                      <MoreVertical class="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" class="w-48">
                    <DropdownMenuItem v-if="video.package?.videoUrl" as-child>
                      <a
                        :href="video.package.videoUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink class="size-4" />
                        <span>Open Video URL</span>
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem v-if="video.drive?.webViewLink" as-child>
                      <a
                        :href="video.drive.webViewLink"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <HardDrive class="size-4" />
                        <span>Open in Drive</span>
                      </a>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <FormField label="Note (optional)" html-for="video-decision-note" class="mb-3">
                <Input
                  id="video-decision-note"
                  v-model="note"
                  placeholder="Optional note saved with Approve or Reject..."
                />
              </FormField>
              <div class="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
                  :disabled="busy"
                  @click="handleReject"
                >
                  <Loader2 v-if="busy" class="size-4 animate-spin" />
                  <XCircle v-else class="size-4" />
                  Reject
                </Button>
                <Button
                  type="button"
                  size="sm"
                  class="bg-success text-success-foreground hover:bg-success/90"
                  :disabled="busy"
                  @click="handleApprove"
                >
                  <Loader2 v-if="busy" class="size-4 animate-spin" />
                  <CheckCircle2 v-else class="size-4" />
                  Approve
                </Button>
              </div>
            </Card>

            <Card class="p-4">
              <div class="mb-3 text-sm font-bold">Request changes</div>
              <FormField label="Scope" html-for="video-change-scope" class="mb-3">
                <Select :model-value="changeScope" @update:model-value="setChangeScope">
                  <SelectTrigger id="video-change-scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="metadata">metadata</SelectItem>
                    <SelectItem value="thumbnail">thumbnail</SelectItem>
                    <SelectItem value="rebuild">rebuild</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <Input
                v-model="changeText"
                placeholder="Describe what to change..."
                class="mb-3"
                @keyup.enter="handleChanges"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-full border-warning/30 bg-warning/10 text-warning hover:bg-warning/20 hover:text-warning"
                :disabled="busy || !changeText.trim()"
                @click="handleChanges"
              >
                <Loader2 v-if="busy" class="size-4 animate-spin" />
                Request changes
              </Button>
            </Card>
          </div>
        </div>
      </template>

      <!-- Publish stage -->
      <PublishStep v-else-if="video.status === 'approved'" :video="video" />

      <!-- Published -->
      <Card v-else-if="video.status === 'published'" class="p-5">
        <div class="mb-2 text-base font-bold">Published on YouTube</div>
        <a
          v-if="video.youtubeVideoId"
          :href="`https://youtu.be/${video.youtubeVideoId}`"
          target="_blank"
          rel="noopener noreferrer"
          class="text-base text-primary hover:underline"
        >
          https://youtu.be/{{ video.youtubeVideoId }}
        </a>
      </Card>

      <!-- Failed -->
      <Card v-else-if="video.status === 'failed'" class="p-5">
        <Alert v-if="video.failure" variant="destructive" class="mb-4">
          <AlertDescription>
            Failed at {{ video.failure.step }}: {{ video.failure.message }}
          </AlertDescription>
        </Alert>
        <div class="flex flex-col items-stretch gap-2 sm:flex-row sm:items-end">
          <FormField label="Resume from step (optional)" html-for="video-resume-step" class="flex-1">
            <Select :model-value="resumeFromValue" @update:model-value="setResumeFrom">
              <SelectTrigger id="video-resume-step">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem :value="NO_RESUME_STEP">Auto (last failed step)</SelectItem>
                <SelectItem v-for="step in RESUMABLE_STEPS" :key="step" :value="step">
                  {{ step }}
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <Button
            type="button"
            class="h-10"
            :disabled="busy"
            @click="handleRetry"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <RotateCcw v-else class="size-4" />
            Retry
          </Button>
        </div>
      </Card>

      <!-- Rejected -->
      <template v-else-if="video.status === 'rejected' && hasMedia">
        <VideoMedia :video="video" />
      </template>

      <VideoDetails :video="video" />

      <VideoChatDialog v-model="chatDialog" :video="video" />
    </template>
  </div>
</template>
