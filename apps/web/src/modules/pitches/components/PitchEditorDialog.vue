<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
  <v-dialog v-model="model" max-width="720" scrollable>
    <v-card v-if="pitch" class="pa-2">
      <v-progress-linear v-if="working || pitchesStore.loadingDetail" indeterminate color="primary" />
      <v-card-title class="d-flex align-center justify-space-between">
        <span class="text-h6 font-weight-bold">Edit Pitch</span>
        <StatusChip :status="pitch.status" />
      </v-card-title>

      <v-card-text>
        <v-alert v-if="working" type="info" variant="tonal" class="mb-4">
          The AI is working on this pitch. It can be edited when it returns to review.
        </v-alert>

        <v-img
          v-if="pitch.conceptThumbUrl"
          :src="pitch.conceptThumbUrl"
          max-height="260"
          cover
          rounded="lg"
          class="mb-4"
        />
        <v-alert v-else-if="!pitch.conceptThumbKey" type="warning" variant="tonal" class="mb-4">
          No thumbnail yet. A pitch cannot be approved without one.
        </v-alert>

        <div class="d-flex ga-2 mb-4">
          <v-text-field v-model="note" label="Thumbnail note (optional)" maxlength="500" class="flex-grow-1" />
          <v-btn color="secondary" :loading="working" :disabled="!editable || busy" @click="handleThumbnail">
            New thumbnail
          </v-btn>
        </div>

        <PitchFields v-model="form" :disabled="!editable" />

        <ChatPanel
          v-if="model && canChat"
          class="mt-4"
          api="pitches"
          :path="`/pitches/${pitch.id}`"
          :can-apply="editable"
          :on-changed="chatChanged"
        />
      </v-card-text>

      <v-card-actions class="px-4 pb-4">
        <v-btn color="error" variant="text" :disabled="!editable || busy" @click="confirmDelete = true">
          Delete
        </v-btn>
        <span v-if="editable && problem" class="text-caption text-error">{{ problem }}</span>
        <v-spacer />
        <v-btn variant="text" @click="model = false">Close</v-btn>
        <v-btn
          color="primary"
          :loading="busy"
          :disabled="!editable || !patch || Boolean(problem)"
          @click="handleSave"
        >
          Save
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="confirmDelete" max-width="440">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Delete pitch?</v-card-title>
      <v-card-text>"{{ pitch?.title }}" is removed from the list. This cannot be undone here.</v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="confirmDelete = false">Cancel</v-btn>
        <v-btn color="error" @click="handleDelete">Delete pitch</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
