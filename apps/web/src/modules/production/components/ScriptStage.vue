<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { Loader2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Progress } from '@ui/progress'
import RerenderAlert from '@production/components/RerenderAlert.vue'
import SceneEditorRow from '@production/components/SceneEditorRow.vue'
import { ProductionStore } from '@production/composables/production.store'
import { MAX_SCENES, ScriptStore } from '@production/composables/script.store'
import { ARCHIVABLE_VIDEO_STATUSES, CHANGEABLE_VIDEO_STATUSES } from '@production/types/IProduction.types'
import ChatPanel from '@shared/components/chat/ChatPanel.vue'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { usePolling } from '@shared/composables/usePolling.composable'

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
    buttonClass: 'bg-success text-success-foreground hover:bg-success/90',
  },
  rewrite: {
    title: 'Write the script again?',
    text: 'The whole script is replaced by a new one.',
    action: 'Start rewrite',
    buttonClass: 'bg-warning text-warning-foreground hover:bg-warning/90',
  },
  reject: {
    title: 'Reject this video?',
    text: 'The build stops here and nothing more is paid for.',
    action: 'Reject video',
    buttonClass: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  },
} as const

const dialog = computed(() => (confirming.value ? CONFIRMATIONS[confirming.value] : null))

const onDialogOpenChange = (open: boolean) => {
  if (!open) confirming.value = null
}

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
  <Progress v-if="scriptStore.loading || poller.active.value" class="mb-4" />

  <Alert v-if="scriptStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ scriptStore.error }}</AlertDescription>
  </Alert>

  <Alert v-if="video?.failure" variant="destructive" class="mb-4">
    <AlertDescription>Failed at {{ video.failure.step }}: {{ video.failure.message }}</AlertDescription>
  </Alert>

  <RerenderAlert
    v-if="video"
    :video="video"
    :disabled="scriptStore.dirty || scriptStore.busy"
    hide-failure
    @started="load"
  />

  <template v-if="script">
    <Alert v-if="scriptStore.outdated" variant="warning" class="mb-4">
      <AlertDescription>
        The saved script changed since you started editing. Copy anything you want to keep, then discard your edits to
        load the saved version.
      </AlertDescription>
    </Alert>
    <Alert v-else-if="!script.editable" variant="info" class="mb-4">
      <AlertDescription>
        {{ scriptStore.waiting ? 'This script was planned by an older version and cannot be edited.' : 'This script is read-only now.' }}
      </AlertDescription>
    </Alert>

    <template v-for="(row, index) in scriptStore.rows" :key="row.key">
      <h2 v-if="startsChapter(index) && script.chapters[row.chapter! - 1]" class="my-3 text-base font-bold">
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

    <Card class="p-4">
      <div v-if="scriptStore.waiting" class="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <FormField
          label="What should a rewrite change?"
          html-for="script-rewrite-comment"
          class="flex-1"
        >
          <Input id="script-rewrite-comment" v-model="comment" maxlength="2000" />
        </FormField>
        <Button
          type="button"
          variant="outline"
          class="h-10 border-warning/30 bg-warning/10 text-warning hover:bg-warning/20 hover:text-warning"
          :disabled="!comment.trim() || scriptStore.busy"
          @click="confirming = 'rewrite'"
        >
          Rewrite
        </Button>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span v-if="scriptStore.dirty" class="text-sm text-muted-foreground">
          Unsaved edits. Save or discard them before approving.
        </span>
        <div class="flex-1" />
        <Button
          type="button"
          variant="ghost"
          :disabled="!scriptStore.dirty || scriptStore.busy"
          @click="scriptStore.discard()"
        >
          Discard edits
        </Button>
        <Button
          type="button"
          :disabled="!scriptStore.canSave"
          @click="handleSave"
        >
          <Loader2 v-if="scriptStore.busy" class="size-4 animate-spin" />
          Save
        </Button>
        <Button
          type="button"
          variant="outline"
          class="border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
          :disabled="!scriptStore.waiting || scriptStore.busy"
          @click="confirming = 'reject'"
        >
          Reject
        </Button>
        <Button
          type="button"
          class="bg-success text-success-foreground hover:bg-success/90"
          :disabled="!scriptStore.canApprove"
          @click="confirming = 'approve'"
        >
          Approve
        </Button>
      </div>
    </Card>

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

  <Dialog :open="dialog !== null" @update:open="onDialogOpenChange">
    <DialogContent v-if="dialog" class="sm:max-w-[460px]">
      <DialogHeader>
        <DialogTitle>{{ dialog.title }}</DialogTitle>
        <DialogDescription>
          {{ dialog.text }}
        </DialogDescription>
      </DialogHeader>
      <div v-if="confirming === 'rewrite' && scriptStore.dirty" class="text-sm font-bold text-foreground">
        Your unsaved edits will be lost.
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="confirming = null">Cancel</Button>
        <Button type="button" :class="dialog.buttonClass" @click="handleConfirm">{{ dialog.action }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
