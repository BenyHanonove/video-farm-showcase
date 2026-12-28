<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import PitchFields from '@pitches/components/PitchFields.vue'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { buildPitchCreate, pitchFormError, toPitchForm } from '@pitches/utils/pitchForm.util'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  defaultChannelId?: string
}>()
const emit = defineEmits<{
  created: [id: string]
}>()
const model = defineModel<boolean>({ required: true })

const channelsStore = ChannelsStore()
const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const channelId = ref('')
const form = ref(toPitchForm())
const submitting = ref(false)
const problem = computed(() => pitchFormError(form.value))

// Typed text stays after Cancel; only a successful create clears it
watch(model, (open) => {
  if (open && props.defaultChannelId) channelId.value = props.defaultChannelId
})

const handleSubmit = async () => {
  if (!channelId.value || problem.value) return
  submitting.value = true
  const created = await pitchesStore.createPitch(channelId.value, buildPitchCreate(form.value))
  submitting.value = false
  if (created) {
    snackbar.success('Pitch created. Draw a thumbnail before approving it.')
    form.value = toPitchForm()
    model.value = false
    emit('created', created.id)
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="720" scrollable>
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">New Pitch</v-card-title>
      <v-card-text>
        <v-select
          v-model="channelId"
          :items="channelsStore.channels"
          item-title="name"
          item-value="id"
          label="Channel"
          class="mb-2"
        />
        <PitchFields v-model="form" />
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <span v-if="form.title && problem" class="text-caption text-error">{{ problem }}</span>
        <v-spacer />
        <v-btn variant="text" @click="model = false">Cancel</v-btn>
        <v-btn
          color="primary"
          :loading="submitting"
          :disabled="!channelId || Boolean(problem)"
          @click="handleSubmit"
        >
          Create
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
