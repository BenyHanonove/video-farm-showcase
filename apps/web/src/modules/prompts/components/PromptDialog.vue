<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Textarea } from '@ui/textarea'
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
  <Dialog v-model:open="model">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-[800px]">
      <DialogHeader>
        <DialogTitle>Edit: {{ title }}</DialogTitle>
      </DialogHeader>
      <div>
        <FormField label="Instructions" html-for="prompt-instructions">
          <Textarea
            id="prompt-instructions"
            v-model="draft"
            rows="12"
            class="max-h-[60vh] resize-y"
          />
        </FormField>
        <div class="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>The reply format and safety rules are always added after your text.</span>
          <span :class="draft.length > PROMPT_MAX_LENGTH ? 'font-medium text-destructive' : ''">
            {{ draft.length }} / {{ PROMPT_MAX_LENGTH }}
          </span>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
        <Button
          type="button"
          :disabled="promptsStore.saving || saveDisabled"
          @click="handleSubmit"
        >
          <Loader2 v-if="promptsStore.saving" class="size-4 animate-spin" />
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
