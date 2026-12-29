<script setup lang="ts">
import type { IPitchForm } from '@pitches/utils/pitchForm.util'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Textarea } from '@ui/textarea'

// Inputs shared by the create and edit dialogs
const form = defineModel<IPitchForm>({ required: true })
defineProps<{
  disabled?: boolean
}>()

const setNumericText = (
  key: 'targetMinutes' | 'maxSecondsPerImage',
  value: string | number | undefined,
) => {
  form.value[key] = value === undefined ? '' : String(value)
}
</script>

<template>
  <div class="grid gap-3">
    <FormField label="Title" html-for="pitch-title">
      <Input id="pitch-title" v-model="form.title" maxlength="100" :disabled="disabled" />
    </FormField>
    <FormField label="Summary" html-for="pitch-summary">
      <Textarea
        id="pitch-summary"
        v-model="form.summary"
        maxlength="500"
        rows="2"
        :disabled="disabled"
        class="min-h-[64px]"
      />
    </FormField>
    <FormField label="Production prompt" html-for="pitch-production-prompt">
      <Textarea
        id="pitch-production-prompt"
        v-model="form.productionPrompt"
        maxlength="8000"
        rows="4"
        :disabled="disabled"
      />
    </FormField>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <FormField
        label="Length (minutes)"
        html-for="pitch-target-minutes"
        hint="1 to 30, empty for the default"
      >
        <Input
          id="pitch-target-minutes"
          :model-value="form.targetMinutes"
          type="number"
          min="1"
          max="30"
          :disabled="disabled"
          @update:model-value="setNumericText('targetMinutes', $event)"
        />
      </FormField>
      <FormField
        label="Seconds per picture"
        html-for="pitch-max-seconds"
        hint="3 to 30, empty for the default"
      >
        <Input
          id="pitch-max-seconds"
          :model-value="form.maxSecondsPerImage"
          type="number"
          min="3"
          max="30"
          :disabled="disabled"
          @update:model-value="setNumericText('maxSecondsPerImage', $event)"
        />
      </FormField>
    </div>
    <FormField
      label="Research notes"
      html-for="pitch-research-notes"
      hint="Your notes replace the paid AI research"
    >
      <Textarea
        id="pitch-research-notes"
        v-model="form.notes"
        maxlength="20000"
        rows="3"
        :disabled="disabled"
      />
    </FormField>
    <div class="pt-1 text-sm font-semibold">Brief (all four or none)</div>
    <FormField label="Hook" html-for="pitch-hook">
      <Textarea
        id="pitch-hook"
        v-model="form.hook"
        maxlength="600"
        rows="2"
        :disabled="disabled"
        class="min-h-[64px]"
      />
    </FormField>
    <FormField label="Story" html-for="pitch-story">
      <Textarea
        id="pitch-story"
        v-model="form.story"
        maxlength="600"
        rows="2"
        :disabled="disabled"
        class="min-h-[64px]"
      />
    </FormField>
    <FormField label="Angle" html-for="pitch-angle">
      <Textarea
        id="pitch-angle"
        v-model="form.angle"
        maxlength="600"
        rows="2"
        :disabled="disabled"
        class="min-h-[64px]"
      />
    </FormField>
    <FormField label="Ending" html-for="pitch-ending">
      <Textarea
        id="pitch-ending"
        v-model="form.ending"
        maxlength="600"
        rows="2"
        :disabled="disabled"
        class="min-h-[64px]"
      />
    </FormField>
  </div>
</template>
