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
  <div class="space-y-6">
    <!-- Core details -->
    <section class="space-y-4">
      <div class="space-y-0.5">
        <h3 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Details
        </h3>
      </div>

      <FormField label="Title" html-for="pitch-title">
        <Input
          id="pitch-title"
          v-model="form.title"
          maxlength="100"
          :disabled="disabled"
          placeholder="Compelling video title"
          class="h-10 px-3.5 text-sm"
        />
      </FormField>

      <FormField label="Summary" html-for="pitch-summary">
        <Textarea
          id="pitch-summary"
          v-model="form.summary"
          maxlength="500"
          rows="4"
          :disabled="disabled"
          placeholder="Short summary of the idea and why viewers should click"
          class="min-h-[104px] resize-y px-3.5 py-2.5 text-sm leading-relaxed"
        />
      </FormField>
    </section>

    <!-- Production settings -->
    <section class="space-y-4 border-t pt-5">
      <h3 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Production
      </h3>

      <FormField label="Production prompt" html-for="pitch-production-prompt">
        <Textarea
          id="pitch-production-prompt"
          v-model="form.productionPrompt"
          maxlength="8000"
          rows="7"
          :disabled="disabled"
          placeholder="Instructions for how the script and story should unfold"
          class="min-h-[168px] resize-y px-3.5 py-2.5 text-sm leading-relaxed"
        />
      </FormField>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
            placeholder="Default"
            :disabled="disabled"
            class="h-10 px-3.5 text-sm"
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
            placeholder="Default"
            :disabled="disabled"
            class="h-10 px-3.5 text-sm"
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
          rows="5"
          :disabled="disabled"
          placeholder="Paste source facts, dates, or outline notes here"
          class="min-h-[128px] resize-y px-3.5 py-2.5 text-sm leading-relaxed"
        />
      </FormField>
    </section>

    <!-- Story brief -->
    <section class="rounded-xl border bg-muted/30 p-4 sm:p-5">
      <div class="mb-4 space-y-0.5">
        <h3 class="text-sm font-semibold text-foreground">Brief (all four or none)</h3>
        <p class="text-xs text-muted-foreground">
          Define the narrative arc cleanly across all four beats, or leave all empty.
        </p>
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Hook" html-for="pitch-hook">
          <Textarea
            id="pitch-hook"
            v-model="form.hook"
            maxlength="600"
            rows="4"
            :disabled="disabled"
            placeholder="Opening tension that grabs attention"
            class="min-h-[112px] resize-y bg-card px-3.5 py-2.5 text-sm leading-relaxed"
          />
        </FormField>
        <FormField label="Story" html-for="pitch-story">
          <Textarea
            id="pitch-story"
            v-model="form.story"
            maxlength="600"
            rows="4"
            :disabled="disabled"
            placeholder="How the events unfold"
            class="min-h-[112px] resize-y bg-card px-3.5 py-2.5 text-sm leading-relaxed"
          />
        </FormField>
        <FormField label="Angle" html-for="pitch-angle">
          <Textarea
            id="pitch-angle"
            v-model="form.angle"
            maxlength="600"
            rows="4"
            :disabled="disabled"
            placeholder="The unique lens or paradox"
            class="min-h-[112px] resize-y bg-card px-3.5 py-2.5 text-sm leading-relaxed"
          />
        </FormField>
        <FormField label="Ending" html-for="pitch-ending">
          <Textarea
            id="pitch-ending"
            v-model="form.ending"
            maxlength="600"
            rows="4"
            :disabled="disabled"
            placeholder="Payoff and lasting takeaway"
            class="min-h-[112px] resize-y bg-card px-3.5 py-2.5 text-sm leading-relaxed"
          />
        </FormField>
      </div>
    </section>
  </div>
</template>
