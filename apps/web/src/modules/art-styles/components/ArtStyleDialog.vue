<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import type { IArtStyle } from '@art-styles/types/IArtStyle.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

// Without a style the dialog creates one
const props = defineProps<{
  artStyle: IArtStyle | null
}>()
const model = defineModel<boolean>({ required: true })

const artStylesStore = ArtStylesStore()
const snackbar = SnackbarStore()

const name = ref('')
const basePrompt = ref('')
const negativePrompt = ref('')
const submitting = ref(false)

// The list copy: after a conflict it is reloaded and carries the new timestamp
const current = computed(
  () => artStylesStore.styles.find((s) => s.id === props.artStyle?.id) ?? props.artStyle,
)

watch(model, (open) => {
  if (!open) return
  name.value = props.artStyle?.name ?? ''
  basePrompt.value = props.artStyle?.basePrompt ?? ''
  negativePrompt.value = props.artStyle?.negativePrompt ?? ''
})

const handleSubmit = async () => {
  if (!name.value.trim() || !basePrompt.value.trim()) return
  submitting.value = true
  const fields = { name: name.value.trim(), basePrompt: basePrompt.value.trim() }
  const negative = negativePrompt.value.trim()
  const ok = current.value
    ? await artStylesStore.updateStyle(current.value.id, {
        ...fields,
        negativePrompt: negative || null,
        timestamp: current.value.timestamp,
      })
    : await artStylesStore.createStyle({ ...fields, ...(negative ? { negativePrompt: negative } : {}) })
  submitting.value = false

  if (ok) {
    snackbar.success('Art style saved')
    model.value = false
  } else if (artStylesStore.error) {
    snackbar.error(artStylesStore.error)
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="640">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">
        {{ artStyle ? 'Edit Art Style' : 'New Art Style' }}
      </v-card-title>
      <v-card-text>
        <v-text-field v-model="name" label="Name" maxlength="80" class="mb-4" />
        <v-textarea v-model="basePrompt" label="Base Prompt" maxlength="2000" rows="4" class="mb-4" />
        <v-textarea v-model="negativePrompt" label="Negative Prompt (optional)" maxlength="1000" rows="2" />
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="model = false">Cancel</v-btn>
        <v-btn
          color="primary"
          :loading="submitting"
          :disabled="!name.trim() || !basePrompt.trim()"
          @click="handleSubmit"
        >
          Save
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
