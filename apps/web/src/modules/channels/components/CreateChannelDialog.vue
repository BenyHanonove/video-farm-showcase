<script setup lang="ts">
import { ref } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Textarea } from '@ui/textarea'
import { ChannelsStore } from '@channels/composables/channels.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const model = defineModel<boolean>({ required: true })
const emit = defineEmits<{ created: [id: string] }>()

const channelsStore = ChannelsStore()
const snackbar = SnackbarStore()

const name = ref('')
const nicheSeed = ref('')
const language = ref('en')
const submitting = ref(false)

const handleSubmit = async () => {
  if (!name.value.trim() || !nicheSeed.value.trim()) return
  submitting.value = true
  const created = await channelsStore.createChannel({
    name: name.value.trim(),
    nicheSeed: nicheSeed.value.trim(),
    language: language.value.trim() || 'en',
  })
  submitting.value = false

  if (created) {
    snackbar.success(`Channel "${created.name}" created`)
    name.value = ''
    nicheSeed.value = ''
    language.value = 'en'
    model.value = false
    emit('created', created.id)
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
  }
}
</script>

<template>
  <Dialog v-model:open="model">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>Create Channel</DialogTitle>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="handleSubmit">
        <FormField label="Channel Name" html-for="create-channel-name" required>
          <Input
            id="create-channel-name"
            v-model="name"
            placeholder="e.g. Deep History Mysteries"
            required
          />
        </FormField>
        <FormField label="Niche Seed" html-for="create-channel-niche" required>
          <Textarea
            id="create-channel-niche"
            v-model="nicheSeed"
            placeholder="Describe the channel concept, target audience, and storytelling angle"
            rows="3"
            required
          />
        </FormField>
        <FormField label="Language (ISO code)" html-for="create-channel-language">
          <Input
            id="create-channel-language"
            v-model="language"
            placeholder="en or en-US"
          />
        </FormField>
        <DialogFooter>
          <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
          <Button
            type="submit"
            :disabled="submitting || !name.trim() || !nicheSeed.trim()"
          >
            <Loader2 v-if="submitting" class="size-4 animate-spin" />
            Create
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
