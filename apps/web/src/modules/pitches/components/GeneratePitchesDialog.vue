<script setup lang="ts">
import { ref, watch } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Textarea } from '@ui/textarea'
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
const count = ref<string | number>(3)
const hint = ref('')
const submitting = ref(false)

watch(
  model,
  (open) => {
    if (open && props.defaultChannelId) channelId.value = props.defaultChannelId
  },
  { immediate: true },
)

const setChannelId = (value: AcceptableValue) => {
  if (typeof value === 'string') channelId.value = value
}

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
  <Dialog v-model:open="model">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>Generate Video Pitches</DialogTitle>
      </DialogHeader>
      <div class="grid gap-4">
        <FormField label="Channel" html-for="generate-pitches-channel" required>
          <Select :model-value="channelId || undefined" @update:model-value="setChannelId">
            <SelectTrigger id="generate-pitches-channel">
              <SelectValue placeholder="Select a channel" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                v-for="ch in channelsStore.channels"
                :key="ch.id"
                :value="ch.id"
              >
                {{ ch.name }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Number of Pitches (1–10)" html-for="generate-pitches-count">
          <Input
            id="generate-pitches-count"
            v-model="count"
            type="number"
            min="1"
            max="10"
          />
        </FormField>
        <FormField label="Optional Topic Hint" html-for="generate-pitches-hint">
          <Textarea
            id="generate-pitches-hint"
            v-model="hint"
            placeholder="Focus on a specific era, mystery, or trending angle..."
            rows="3"
          />
        </FormField>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
        <Button
          type="button"
          :disabled="submitting || !channelId"
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          Generate
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
