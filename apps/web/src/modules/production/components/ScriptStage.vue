<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import RerenderAlert from '@production/components/RerenderAlert.vue'
import { ProductionStore } from '@production/composables/production.store'
import { MAX_SCENES, ScriptStore } from '@production/composables/script.store'
import { ARCHIVABLE_VIDEO_STATUSES, CHANGEABLE_VIDEO_STATUSES } from '@production/types/IProduction.types'
import ChatPanel from '@shared/components/chat/ChatPanel.vue'
import SceneEditorRow from '@production/components/SceneEditorRow.vue'
import { usePolling } from '@shared/composables/usePolling.composable'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  videoId: string
}>()

const emit = defineEmits<{
  changed: []
}>()

const scriptStore = ScriptStore()
const productionStore = ProductionStore()
const snackbar = SnackbarStore()

const confirming = ref<'approve' | 'rewrite' | 'reject' | null>(null)
const comment = ref('')

const video = computed(() => (productionStore.selectedVideo?.id === props.videoId ? productionStore.selectedVideo : null))
const script = computed(() => (scriptStore.script?.videoId === props.videoId ? scriptStore.script : null))

// A rewrite runs in the background until the new script waits again
const isWriting = (status?: string) => ['queued', 'preparing', 'changes_requested'].includes(status ?? '')

// A failed status read is tried again
const poller = usePolling(async () => {
  const latest = await scriptStore.refresh(props.videoId)
  return !latest || isWriting(latest.status)
}, 6000)

const load = async () => {
  if (isWriting((await scriptStore.refresh(props.videoId))?.status)) poller.start()
}

const canApply = computed(() => CHANGEABLE_VIDEO_STATUSES.has(script.value?.status ?? 'queued'))
// The script is discussed while it waits for approval and after it was rendered
const sendBlocked = computed(() => {
  const status = script.value?.status ?? 'queued'
  return status === 'awaiting_script_approval' || ARCHIVABLE_VIDEO_STATUSES.has(status)
    ? ''
    : 'The script cannot be discussed while the video is being built.'
})
const reloadAfterChat = async () => {
  await scriptStore.refresh(props.videoId)
  emit('changed')
}

const startsChapter = (index: number) => {
  const chapter = scriptStore.rows[index]?.chapter
  return chapter !== undefined && chapter !== scriptStore.rows[index - 1]?.chapter
}

const report = (ok: boolean, message: string) => {
  if (ok) snackbar.success(message)
  else if (scriptStore.error) snackbar.error(scriptStore.error)
}

const handleSave = async () => {
  const ok = await scriptStore.save()
  report(ok, 'Script saved')
  if (ok) emit('changed')
}

const handleConfirm = async () => {
  const action = confirming.value
  confirming.value = null
  if (action === 'approve') {
    const ok = await scriptStore.approve()
    report(ok, 'Script approved, the build continues')
    if (ok) emit('changed')
  } else if (action === 'reject') {
    const ok = await scriptStore.reject()
    report(ok, 'Video rejected')
    if (ok) emit('changed')
  } else if (action === 'rewrite') {
    const ok = await scriptStore.rewrite(comment.value)
    report(ok, 'Rewrite started')
    if (ok) {
      comment.value = ''
      poller.start()
      emit('changed')
    }
  }
}

const CONFIRMATIONS = {
  approve: {
    title: 'Approve this script?',
    text: 'This starts image and audio generation, which costs money. The script cannot be edited afterwards.',
    action: 'Start paid build',
    color: 'success',
  },
  rewrite: {
    title: 'Write the script again?',
    text: 'The whole script is replaced by a new one.',
    action: 'Start rewrite',
    color: 'warning',
  },
  reject: {
    title: 'Reject this video?',
    text: 'The build stops here and nothing more is paid for.',
    action: 'Reject video',
    color: 'error',
  },
} as const

const dialog = computed(() => (confirming.value ? CONFIRMATIONS[confirming.value] : null))

const warnOnUnload = (event: BeforeUnloadEvent) => {
  if (scriptStore.dirty) event.preventDefault()
}

onBeforeRouteLeave(() => {
  if (!scriptStore.dirty) return true
  if (!window.confirm('Leave and lose your unsaved script edits?')) return false
  scriptStore.discard()
  return true
})

watch(
  () => props.videoId,
  (next) => {
    poller.stop()
    if (next) void load()
  },
)

onMounted(() => {
  window.addEventListener('beforeunload', warnOnUnload)
  void load()
})
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnOnUnload))
</script>

<template>
  <v-progress-linear v-if="scriptStore.loading || poller.active.value" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="scriptStore.error" type="error" variant="tonal" class="mb-4">
    {{ scriptStore.error }}
  </v-alert>

  <v-alert v-if="video?.failure" type="error" variant="tonal" class="mb-4">
    Failed at {{ video.failure.step }}: {{ video.failure.message }}
  </v-alert>

  <RerenderAlert
    v-if="video"
    :video="video"
    :disabled="scriptStore.dirty || scriptStore.busy"
    hide-failure
    @started="load"
  />

  <template v-if="script">
    <v-alert v-if="scriptStore.outdated" type="warning" variant="tonal" class="mb-4">
      The saved script changed since you started editing. Copy anything you want to keep, then discard your edits to load
      the saved version.
    </v-alert>
    <v-alert v-else-if="!script.editable" type="info" variant="tonal" class="mb-4">
      {{ scriptStore.waiting ? 'This script was planned by an older version and cannot be edited.' : 'This script is read-only now.' }}
    </v-alert>

    <template v-for="(row, index) in scriptStore.rows" :key="row.key">
      <h2 v-if="startsChapter(index) && script.chapters[row.chapter! - 1]" class="text-subtitle-1 font-weight-bold my-3">
        {{ script.chapters[row.chapter! - 1]?.title }}
      </h2>
      <SceneEditorRow
        v-model="scriptStore.rows[index]!"
        :number="index + 1"
        :editable="script.editable"
        :disabled="scriptStore.busy"
        :problem="script.editable ? (scriptStore.problems[index] ?? '') : ''"
        :can-insert="scriptStore.rows.length < MAX_SCENES"
        :can-remove="scriptStore.rows.length > 1"
        @insert="scriptStore.insert(index + 1)"
        @remove="scriptStore.remove(index)"
      />
    </template>

    <v-card class="pa-4">
      <div v-if="scriptStore.waiting" class="d-flex ga-2 align-start mb-2">
        <v-text-field v-model="comment" label="What should a rewrite change?" maxlength="2000" class="flex-grow-1" />
        <v-btn
          color="warning"
          variant="tonal"
          :disabled="!comment.trim() || scriptStore.busy"
          @click="confirming = 'rewrite'"
        >
          Rewrite
        </v-btn>
      </div>
      <div class="d-flex flex-wrap align-center ga-2">
        <span v-if="scriptStore.dirty" class="text-body-2 text-medium-emphasis">
          Unsaved edits. Save or discard them before approving.
        </span>
        <v-spacer />
        <v-btn variant="text" :disabled="!scriptStore.dirty || scriptStore.busy" @click="scriptStore.discard()">
          Discard edits
        </v-btn>
        <v-btn color="primary" :loading="scriptStore.busy" :disabled="!scriptStore.canSave" @click="handleSave">
          Save
        </v-btn>
        <v-btn
          color="error"
          variant="tonal"
          :disabled="!scriptStore.waiting || scriptStore.busy"
          @click="confirming = 'reject'"
        >
          Reject
        </v-btn>
        <v-btn color="success" :disabled="!scriptStore.canApprove" @click="confirming = 'approve'">Approve</v-btn>
      </div>
    </v-card>

    <ChatPanel
      class="mt-4"
      api="production"
      :path="`/videos/${videoId}`"
      target="script"
      :can-apply="canApply"
      :apply-blocked="scriptStore.dirty ? 'Save or discard your script edits before applying a change.' : ''"
      :send-blocked="sendBlocked"
      :on-changed="reloadAfterChat"
    />
  </template>

  <v-dialog :model-value="dialog !== null" max-width="460" @update:model-value="confirming = null">
    <v-card v-if="dialog" class="pa-2">
      <v-card-title class="text-h6">{{ dialog.title }}</v-card-title>
      <v-card-text>
        {{ dialog.text }}
        <div v-if="confirming === 'rewrite' && scriptStore.dirty" class="mt-2 font-weight-bold">
          Your unsaved edits will be lost.
        </div>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="confirming = null">Cancel</v-btn>
        <v-btn :color="dialog.color" variant="flat" @click="handleConfirm">{{ dialog.action }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
