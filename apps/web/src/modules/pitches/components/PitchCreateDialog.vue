<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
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

const setChannelId = (value: AcceptableValue) => {
  if (typeof value === 'string') channelId.value = value
}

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
  <Dialog v-model:open="model">
    <DialogContent
      :aria-describedby="undefined"
      class="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[920px]"
    >
      <DialogHeader class="border-b px-6 py-4 pr-12">
        <DialogTitle class="text-lg font-semibold tracking-tight">New Pitch</DialogTitle>
      </DialogHeader>
      <div class="flex-1 space-y-6 overflow-y-auto px-6 py-5">
        <FormField label="Channel" html-for="create-pitch-channel">
          <Select :model-value="channelId || undefined" @update:model-value="setChannelId">
            <SelectTrigger id="create-pitch-channel" class="h-10">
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
        <PitchFields v-model="form" />
      </div>
      <DialogFooter class="items-center gap-2 border-t bg-muted/30 px-6 py-3.5">
        <span v-if="form.title && problem" class="mr-auto text-xs text-destructive">
          {{ problem }}
        </span>
        <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
        <Button
          type="button"
          :disabled="submitting || !channelId || Boolean(problem)"
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          Create
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
