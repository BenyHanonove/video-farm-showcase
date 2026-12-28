<script setup lang="ts">
import type { ISceneRow } from '@production/composables/script.store'

defineProps<{
  number: number
  editable: boolean
  disabled: boolean
  problem: string
  canInsert: boolean
  canRemove: boolean
}>()

defineEmits<{
  insert: []
  remove: []
}>()

const scene = defineModel<ISceneRow>({ required: true })
</script>

<template>
  <v-card variant="outlined" class="pa-4 mb-3">
    <div class="d-flex align-center ga-2 mb-2">
      <span class="text-subtitle-2 font-weight-bold">Scene {{ number }}</span>
      <v-chip size="x-small" variant="tonal">{{ scene.visual }}</v-chip>
      <span v-if="scene.estSeconds !== undefined" class="text-caption text-medium-emphasis">
        about {{ scene.estSeconds }}s
      </span>
      <v-spacer />
      <template v-if="editable">
        <v-btn size="small" variant="text" prepend-icon="mdi-plus" :disabled="disabled || !canInsert" @click="$emit('insert')">
          Insert after
        </v-btn>
        <v-btn
          size="small"
          variant="text"
          color="error"
          prepend-icon="mdi-delete-outline"
          :disabled="disabled || !canRemove"
          @click="$emit('remove')"
        >
          Delete
        </v-btn>
      </template>
    </div>

    <v-textarea
      v-model="scene.speech"
      label="Narration"
      rows="2"
      auto-grow
      :readonly="!editable"
      :disabled="disabled"
      :error-messages="problem || undefined"
    />
    <v-textarea
      v-if="editable"
      v-model="scene.picture"
      label="Picture"
      rows="2"
      auto-grow
      :disabled="disabled"
    />
    <v-textarea v-else :model-value="scene.picture || scene.visualPrompt" label="Picture" rows="2" auto-grow readonly />
    <div class="d-flex flex-wrap align-center ga-3">
      <v-text-field
        v-model="scene.overlayText"
        label="Overlay text"
        class="flex-grow-1"
        hide-details
        :readonly="!editable"
        :disabled="disabled"
      />
      <v-switch
        v-model="scene.pause"
        label="Pause after"
        color="primary"
        hide-details
        :readonly="!editable"
        :disabled="disabled"
      />
    </div>
  </v-card>
</template>
