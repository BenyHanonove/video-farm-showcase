<script setup lang="ts">
import { ref, watch } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  defaultChannelId?: string
}>()
const emit = defineEmits<{
  generated: []
}>()
const model = defineModel<boolean>({ required: true })

const channelsStore = ChannelsStore()
const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const channelId = ref('')
const count = ref(3)
const hint = ref('')
const submitting = ref(false)

watch(
  model,
  (open) => {
    if (open && props.defaultChannelId) channelId.value = props.defaultChannelId
  },
  { immediate: true },
)

const handleSubmit = async () => {
  if (!channelId.value) return
  submitting.value = true
  const ok = await pitchesStore.generatePitches(channelId.value, {
    count: Number(count.value) || 3,
    ...(hint.value.trim() ? { hint: hint.value.trim() } : {}),
  })
  submitting.value = false

  if (ok) {
    snackbar.success('Pitch generation started')
    hint.value = ''
    model.value = false
    emit('generated')
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="520">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Generate Video Pitches</v-card-title>
      <v-card-text>
        <v-select
          v-model="channelId"
          :items="channelsStore.channels"
          item-title="name"
          item-value="id"
          label="Channel"
          required
          class="mb-4"
        />
        <v-text-field
          v-model.number="count"
          type="number"
          min="1"
          max="10"
          label="Number of Pitches (1–10)"
          class="mb-4"
        />
        <v-textarea
          v-model="hint"
          label="Optional Topic Hint"
          placeholder="Focus on a specific era, mystery, or trending angle..."
          rows="3"
        />
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="model = false">Cancel</v-btn>
        <v-btn color="primary" :loading="submitting" :disabled="!channelId" @click="handleSubmit">
          Generate
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
