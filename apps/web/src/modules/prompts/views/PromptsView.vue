<script setup lang="ts">
import { onMounted, ref } from 'vue'
import PromptDialog from '@prompts/components/PromptDialog.vue'
import { PromptsStore } from '@prompts/composables/prompts.store'
import type { PromptKey } from '@prompts/types/IPrompt.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const titles: Record<PromptKey, string> = {
  bible: 'Channel bible',
  bibleRevision: 'Bible revision',
  pitch: 'Pitches',
  pitchRevision: 'Pitch revision',
  research: 'Research',
  outline: 'Outline',
  chapter: 'Chapter',
  review: 'Script review',
  scenes: 'Scenes',
  metadata: 'Video metadata',
  chat: 'Chat (pitches and videos)',
}

const promptsStore = PromptsStore()
const snackbar = SnackbarStore()

const dialogOpen = ref(false)
const editing = ref<PromptKey | null>(null)
const resetting = ref<PromptKey | null>(null)

const openDialog = (key: PromptKey) => {
  editing.value = key
  dialogOpen.value = true
}

const notify = (ok: boolean, message: string) => {
  if (ok) snackbar.success(message)
  else if (promptsStore.error) snackbar.error(promptsStore.error)
}

const handleRestore = async (key: PromptKey) => {
  notify(await promptsStore.restorePrevious(key), `${titles[key]}: previous text restored`)
}

const handleReset = async () => {
  const key = resetting.value
  if (!key) return
  resetting.value = null
  notify(await promptsStore.resetPrompt(key), `${titles[key]}: back to default`)
}

onMounted(promptsStore.fetchPrompts)
</script>

<template>
  <PageHeader title="Prompts" subtitle="Instructions for each AI step. Changes apply to the next call." />

  <v-progress-linear v-if="promptsStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="promptsStore.error" type="error" variant="tonal" class="mb-4">
    {{ promptsStore.error }}
  </v-alert>

  <v-row dense>
    <v-col v-for="prompt in promptsStore.prompts" :key="prompt.key" cols="12" md="6">
      <v-card class="pa-4 h-100 d-flex flex-column">
        <div class="d-flex align-center justify-space-between ga-2 mb-2">
          <div class="text-subtitle-1 font-weight-bold">{{ titles[prompt.key] }}</div>
          <v-chip size="small" variant="tonal" :color="prompt.custom ? 'primary' : undefined">
            {{ prompt.custom ? 'Custom' : 'Default' }}
          </v-chip>
        </div>
        <div class="text-body-2 mb-2 preview">{{ prompt.template }}</div>
        <v-spacer />
        <div class="d-flex justify-end flex-wrap ga-2">
          <v-btn
            v-if="prompt.previous !== undefined"
            variant="text"
            size="small"
            :disabled="promptsStore.saving || !promptsStore.canSave(prompt.key, prompt.previous)"
            @click="handleRestore(prompt.key)"
          >
            Restore previous
          </v-btn>
          <v-btn
            v-if="prompt.custom"
            variant="text"
            size="small"
            color="error"
            :disabled="promptsStore.saving"
            @click="resetting = prompt.key"
          >
            Reset to default
          </v-btn>
          <v-btn variant="text" size="small" @click="openDialog(prompt.key)">Edit</v-btn>
        </div>
      </v-card>
    </v-col>
  </v-row>

  <PromptDialog v-model="dialogOpen" :prompt-key="editing" :title="editing ? titles[editing] : ''" />

  <v-dialog :model-value="resetting !== null" max-width="440" @update:model-value="resetting = null">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Reset to default?</v-card-title>
      <v-card-text>
        Your text for "{{ resetting ? titles[resetting] : '' }}" and its previous version are deleted.
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="resetting = null">Cancel</v-btn>
        <v-btn color="error" @click="handleReset">Reset</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.preview {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
  white-space: pre-line;
}
</style>
