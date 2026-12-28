<script setup lang="ts">
import type { IPitchForm } from '@pitches/utils/pitchForm.util'

// Inputs shared by the create and edit dialogs
const form = defineModel<IPitchForm>({ required: true })
defineProps<{
  disabled?: boolean
}>()
</script>

<template>
  <v-text-field v-model="form.title" label="Title" maxlength="100" :disabled="disabled" class="mb-2" />
  <v-textarea v-model="form.summary" label="Summary" maxlength="500" rows="2" auto-grow :disabled="disabled" />
  <v-textarea
    v-model="form.productionPrompt"
    label="Production prompt"
    maxlength="8000"
    rows="4"
    auto-grow
    :disabled="disabled"
  />
  <v-row dense>
    <v-col cols="12" sm="6">
      <v-text-field
        v-model="form.targetMinutes"
        type="number"
        min="1"
        max="30"
        label="Length (minutes)"
        hint="1 to 30, empty for the default"
        :disabled="disabled"
      />
    </v-col>
    <v-col cols="12" sm="6">
      <v-text-field
        v-model="form.maxSecondsPerImage"
        type="number"
        min="3"
        max="30"
        label="Seconds per picture"
        hint="3 to 30, empty for the default"
        :disabled="disabled"
      />
    </v-col>
  </v-row>
  <v-textarea
    v-model="form.notes"
    label="Research notes"
    hint="Your notes replace the paid AI research"
    maxlength="20000"
    rows="3"
    auto-grow
    :disabled="disabled"
    class="mb-2"
  />
  <div class="text-subtitle-2 font-weight-bold my-2">Brief (all four or none)</div>
  <v-textarea v-model="form.hook" label="Hook" maxlength="600" rows="2" auto-grow :disabled="disabled" />
  <v-textarea v-model="form.story" label="Story" maxlength="600" rows="2" auto-grow :disabled="disabled" />
  <v-textarea v-model="form.angle" label="Angle" maxlength="600" rows="2" auto-grow :disabled="disabled" />
  <v-textarea v-model="form.ending" label="Ending" maxlength="600" rows="2" auto-grow :disabled="disabled" />
</template>
