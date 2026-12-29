<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Textarea } from '@ui/textarea'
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
  <Dialog v-model:open="model">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-[640px]">
      <DialogHeader>
        <DialogTitle>{{ artStyle ? 'Edit Art Style' : 'New Art Style' }}</DialogTitle>
      </DialogHeader>
      <div class="grid gap-4">
        <FormField label="Name" html-for="art-style-name" required>
          <Input id="art-style-name" v-model="name" maxlength="80" />
        </FormField>
        <FormField label="Base Prompt" html-for="art-style-base-prompt" required>
          <Textarea id="art-style-base-prompt" v-model="basePrompt" rows="4" maxlength="2000" />
        </FormField>
        <FormField label="Negative Prompt (optional)" html-for="art-style-negative-prompt">
          <Textarea
            id="art-style-negative-prompt"
            v-model="negativePrompt"
            rows="2"
            maxlength="1000"
          />
        </FormField>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
        <Button
          type="button"
          :disabled="submitting || !name.trim() || !basePrompt.trim()"
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
