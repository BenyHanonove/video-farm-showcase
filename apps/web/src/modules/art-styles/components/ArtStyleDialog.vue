<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Textarea } from '@ui/textarea'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import { ASPECT_RATIOS, type AspectRatio, type IArtStyle } from '@art-styles/types/IArtStyle.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/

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
const paletteText = ref('')
const aspectRatio = ref<AspectRatio>('16:9')
const submitting = ref(false)

// The list copy: after a conflict it is reloaded and carries the new timestamp
const current = computed(
  () => artStylesStore.styles.find((s) => s.id === props.artStyle?.id) ?? props.artStyle,
)

const parsedPalette = computed(() =>
  paletteText.value
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean),
)

const paletteError = computed(() => {
  if (parsedPalette.value.length > 8) return 'Palette supports at most 8 colors.'
  const invalid = parsedPalette.value.find((hex) => !HEX_COLOR_RE.test(hex))
  if (invalid) return `Invalid hex color "${invalid}". Use #RRGGBB format.`
  return null
})

const setAspectRatio = (value: AcceptableValue) => {
  if (typeof value === 'string' && (ASPECT_RATIOS as readonly string[]).includes(value)) {
    aspectRatio.value = value as AspectRatio
  }
}

watch(model, (open) => {
  if (!open) return
  name.value = props.artStyle?.name ?? ''
  basePrompt.value = props.artStyle?.basePrompt ?? ''
  negativePrompt.value = props.artStyle?.negativePrompt ?? ''
  paletteText.value = (props.artStyle?.palette ?? []).join(', ')
  aspectRatio.value = props.artStyle?.aspectRatio ?? '16:9'
})

const handleSubmit = async () => {
  if (!name.value.trim() || !basePrompt.value.trim() || paletteError.value) return
  submitting.value = true
  const fields = {
    name: name.value.trim(),
    basePrompt: basePrompt.value.trim(),
    palette: parsedPalette.value,
    aspectRatio: aspectRatio.value,
  }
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
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Aspect Ratio" html-for="art-style-aspect-ratio">
            <Select :model-value="aspectRatio" @update:model-value="setAspectRatio">
              <SelectTrigger id="art-style-aspect-ratio">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="ratio in ASPECT_RATIOS" :key="ratio" :value="ratio">
                  {{ ratio }}
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Palette (0–8 #RRGGBB colors)" html-for="art-style-palette">
            <Input
              id="art-style-palette"
              v-model="paletteText"
              placeholder="#112233, #AABBCC"
            />
            <p v-if="paletteError" class="mt-1 text-xs text-destructive">{{ paletteError }}</p>
            <div v-else-if="parsedPalette.length > 0" class="mt-2 flex flex-wrap gap-1.5">
              <span
                v-for="hex in parsedPalette"
                :key="hex"
                class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px]"
              >
                <span class="size-2.5 rounded-full border border-border" :style="{ backgroundColor: hex }" />
                {{ hex }}
              </span>
            </div>
          </FormField>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
        <Button
          type="button"
          :disabled="submitting || !name.trim() || !basePrompt.trim() || Boolean(paletteError)"
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="size-4 animate-spin" />
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
