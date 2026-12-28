<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PROMPT_MAX_LENGTH, PromptsStore } from '@prompts/composables/prompts.store'
import type { PromptKey } from '@prompts/types/IPrompt.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  promptKey: PromptKey | null
  title: string
}>()
const model = defineModel<boolean>({ required: true })

const promptsStore = PromptsStore()
const snackbar = SnackbarStore()

const draft = ref('')
const current = computed(() => promptsStore.prompts.find((p) => p.key === props.promptKey))

// Only on opening: a reload after a conflict keeps what was typed
watch(model, (open) => {
  if (open) draft.value = current.value?.template ?? ''
})

const saveDisabled = computed(
  () => !props.promptKey || !promptsStore.canSave(props.promptKey, draft.value),
)

const handleSubmit = async () => {
  if (!props.promptKey) return
  if (await promptsStore.savePrompt(props.promptKey, draft.value)) {
    snackbar.success('Prompt saved')
    model.value = false
  } else if (promptsStore.error) {
    snackbar.error(promptsStore.error)
  }
}
</script>

<template>
  <v-dialog v-model="model" max-width="800">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Edit: {{ title }}</v-card-title>
      <v-card-text>
        <v-textarea
          v-model="draft"
          label="Instructions"
          :counter="PROMPT_MAX_LENGTH"
          persistent-counter
          rows="12"
          auto-grow
        />
        <div class="text-caption text-medium-emphasis mt-2">
          The reply format and safety rules are always added after your text.
        </div>
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="model = false">Cancel</v-btn>
        <v-btn
          color="primary"
          :loading="promptsStore.saving"
          :disabled="saveDisabled"
          @click="handleSubmit"
        >
          Save
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
