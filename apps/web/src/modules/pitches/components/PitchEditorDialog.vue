<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Loader2, RefreshCw } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Progress } from '@ui/progress'
import PitchFields from '@pitches/components/PitchFields.vue'
import { PitchesStore } from '@pitches/composables/pitches.store'
import type { IPitch } from '@pitches/types/IPitch.types'
import type { IChatChange } from '@shared/types/IChat.types'
import { buildPitchPatch, mergePitchForm, pitchFormError, toPitchForm } from '@pitches/utils/pitchForm.util'
import ChatPanel from '@shared/components/chat/ChatPanel.vue'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { usePolling } from '@shared/composables/usePolling.composable'

const props = defineProps<{
  pitch: IPitch | null
}>()
const model = defineModel<boolean>({ required: true })

const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const form = ref(toPitchForm())
// The server copy the form was last filled from
let baseline = toPitchForm()
let loadedId: string | undefined
const note = ref('')
const busy = ref(false)
const confirmDelete = ref(false)
// Set while our thumbnail job runs, to tell a new picture from a failure
const awaited = ref<{ id: string; key?: string } | null>(null)

const editable = computed(() => props.pitch?.status === 'pending_review')
const working = computed(() => props.pitch?.status === 'revising' || props.pitch?.status === 'generating')
const problem = computed(() => pitchFormError(form.value, Boolean(props.pitch?.brief)))
const patch = computed(() => (props.pitch ? buildPitchPatch(props.pitch, form.value) : null))

// Refetches must not overwrite unsaved text
watch(
  [model, () => props.pitch?.id, () => props.pitch?.timestamp],
  ([open], [wasOpen]) => {
    if (!open) return
    const next = toPitchForm(props.pitch)
    if (!wasOpen || props.pitch?.id !== loadedId) {
      form.value = { ...next }
      note.value = ''
      loadedId = props.pitch?.id
    } else {
      mergePitchForm(form.value, baseline, next)
    }
    baseline = next
  },
  { immediate: true },
)

const polling = usePolling(async () => {
  const id = props.pitch?.id
  if (!model.value || !id) return false
  const next = await pitchesStore.refreshPitch(id)
  return !next || next.status === 'revising' || next.status === 'generating'
})

watch(
  () => model.value && working.value,
  (run) => (run ? polling.start() : polling.stop()),
  { immediate: true },
)

watch(
  () => [props.pitch?.id, props.pitch?.status] as const,
  ([id, status]) => {
    const job = awaited.value
    if (!job || job.id !== id || status !== 'pending_review') return
    awaited.value = null
    if (props.pitch?.conceptThumbKey === job.key) snackbar.error('The new thumbnail failed. Try again.')
    else snackbar.success('New thumbnail ready')
  },
)

// A generating or failed pitch has no text to talk about
const canChat = computed(() => ['pending_review', 'revising', 'approved', 'rejected'].includes(props.pitch?.status ?? ''))
// Bound to one pitch, for the chat that keeps it
const chatChanged = computed(() => {
  const id = props.pitch?.id ?? ''
  return async (change: IChatChange | null) => {
    if (change?.pitch) pitchesStore.applyPitch(change.pitch as IPitch)
    else await pitchesStore.refreshPitch(id)
  }
})

const report = () => {
  if (pitchesStore.error) snackbar.error(pitchesStore.error)
}

const handleSave = async () => {
  if (!props.pitch || !patch.value || problem.value) return
  busy.value = true
  const ok = await pitchesStore.updatePitch(props.pitch.id, patch.value)
  busy.value = false
  if (ok) {
    snackbar.success('Pitch saved')
    model.value = false
  } else report()
}

const handleThumbnail = async () => {
  if (!props.pitch) return
  const { id, conceptThumbKey, timestamp } = props.pitch
  busy.value = true
  const text = note.value.trim()
  const ok = await pitchesStore.regenerateThumbnail(id, { ...(text ? { note: text } : {}), timestamp })
  busy.value = false
  if (ok) awaited.value = { id, key: conceptThumbKey }
  else report()
}

const handleDelete = async () => {
  if (!props.pitch) return
  confirmDelete.value = false
  busy.value = true
  const ok = await pitchesStore.deletePitch(props.pitch.id, props.pitch.timestamp)
  busy.value = false
  if (ok) {
    snackbar.info('Pitch deleted')
    model.value = false
  } else report()
}
</script>

<template>
  <Dialog v-model:open="model">
    <DialogContent
      v-if="pitch"
      :aria-describedby="undefined"
      class="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[920px]"
    >
      <Progress v-if="working || pitchesStore.loadingDetail" class="rounded-none" />
      <DialogHeader class="flex-row items-center justify-between gap-3 space-y-0 border-b px-6 py-4 pr-12">
        <DialogTitle class="text-lg font-semibold tracking-tight">Edit Pitch</DialogTitle>
        <StatusChip :status="pitch.status" />
      </DialogHeader>

      <div class="flex-1 space-y-6 overflow-y-auto px-6 py-5">
        <Alert v-if="working" variant="info">
          <AlertDescription>
            The AI is working on this pitch. It can be edited when it returns to review.
          </AlertDescription>
        </Alert>

        <!-- Thumbnail section -->
        <section class="rounded-xl border bg-muted/30 p-4">
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-[240px_1fr] sm:items-center">
            <img
              v-if="pitch.conceptThumbUrl"
              :src="pitch.conceptThumbUrl"
              :alt="pitch.title"
              class="aspect-video w-full rounded-lg border bg-card object-cover shadow-xs"
            />
            <div
              v-else-if="!pitch.conceptThumbKey"
              class="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed bg-card px-4 text-center text-xs text-muted-foreground"
            >
              No thumbnail yet. A pitch cannot be approved without one.
            </div>
            <div
              v-else
              class="flex aspect-video w-full items-center justify-center rounded-lg border bg-card px-4 text-center text-xs text-muted-foreground"
            >
              Thumbnail queued
            </div>

            <div class="space-y-3">
              <FormField label="Thumbnail note (optional)" html-for="pitch-thumb-note">
                <Input
                  id="pitch-thumb-note"
                  v-model="note"
                  maxlength="500"
                  placeholder="Describe any changes you want in the new thumbnail"
                  class="h-10 bg-card px-3.5 text-sm"
                />
              </FormField>
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  :disabled="!editable || busy"
                  class="bg-card"
                  @click="handleThumbnail"
                >
                  <Loader2 v-if="working" class="size-4 animate-spin" />
                  <RefreshCw v-else class="size-4" />
                  New thumbnail
                </Button>
              </div>
            </div>
          </div>
        </section>

        <PitchFields v-model="form" :disabled="!editable" />

        <div v-if="model && canChat" class="border-t pt-5">
          <ChatPanel
            api="pitches"
            :path="`/pitches/${pitch.id}`"
            :can-apply="editable"
            :on-changed="chatChanged"
          />
        </div>
      </div>

      <DialogFooter class="items-center gap-2 border-t bg-muted/30 px-6 py-3.5">
        <Button
          type="button"
          variant="ghost"
          class="text-destructive hover:bg-destructive/10 hover:text-destructive sm:mr-auto"
          :disabled="!editable || busy"
          @click="confirmDelete = true"
        >
          Delete
        </Button>
        <span v-if="editable && problem" class="text-xs text-destructive">{{ problem }}</span>
        <Button type="button" variant="ghost" @click="model = false">Close</Button>
        <Button
          type="button"
          :disabled="busy || !editable || !patch || Boolean(problem)"
          @click="handleSave"
        >
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Dialog v-model:open="confirmDelete">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>Delete pitch?</DialogTitle>
      </DialogHeader>
      <p class="text-sm text-muted-foreground">
        "{{ pitch?.title }}" is removed from the list. This cannot be undone here.
      </p>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="confirmDelete = false">Cancel</Button>
        <Button type="button" variant="destructive" @click="handleDelete">Delete pitch</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
