<script setup lang="ts">
import { ref } from 'vue'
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
  <v-dialog v-model="model" max-width="520">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Create Channel</v-card-title>
      <v-card-text>
        <v-form @submit.prevent="handleSubmit">
          <v-text-field
            v-model="name"
            label="Channel Name"
            placeholder="e.g. Deep History Mysteries"
            required
            class="mb-4"
          />
          <v-textarea
            v-model="nicheSeed"
            label="Niche Seed"
            placeholder="Describe the channel concept, target audience, and storytelling angle"
            rows="3"
            required
            class="mb-4"
          />
          <v-text-field
            v-model="language"
            label="Language (ISO code)"
            placeholder="en or en-US"
            class="mb-2"
          />
        </v-form>
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="model = false">Cancel</v-btn>
        <v-btn color="primary" :loading="submitting" @click="handleSubmit">Create</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
