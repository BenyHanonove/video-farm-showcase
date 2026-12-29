<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/dialog'
import { Progress } from '@ui/progress'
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
  <Progress v-if="promptsStore.loading" class="mb-4" />

  <Alert v-if="promptsStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ promptsStore.error }}</AlertDescription>
  </Alert>

  <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
    <Card v-for="prompt in promptsStore.prompts" :key="prompt.key" class="flex h-full flex-col p-4">
      <div class="mb-2 flex items-center justify-between gap-2">
        <div class="text-base font-semibold">{{ titles[prompt.key] }}</div>
        <Badge :variant="prompt.custom ? 'default' : 'muted'">
          {{ prompt.custom ? 'Custom' : 'Default' }}
        </Badge>
      </div>
      <div class="preview mb-2 text-sm text-muted-foreground">{{ prompt.template }}</div>
      <div class="mt-auto flex flex-wrap justify-end gap-2 pt-2">
        <Button
          v-if="prompt.previous !== undefined"
          type="button"
          variant="ghost"
          size="sm"
          :disabled="promptsStore.saving || !promptsStore.canSave(prompt.key, prompt.previous)"
          @click="handleRestore(prompt.key)"
        >
          Restore previous
        </Button>
        <Button
          v-if="prompt.custom"
          type="button"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive"
          :disabled="promptsStore.saving"
          @click="resetting = prompt.key"
        >
          Reset to default
        </Button>
        <Button type="button" variant="ghost" size="sm" @click="openDialog(prompt.key)">Edit</Button>
      </div>
    </Card>
  </div>

  <PromptDialog v-model="dialogOpen" :prompt-key="editing" :title="editing ? titles[editing] : ''" />

  <Dialog
    :open="resetting !== null"
    @update:open="(open) => { if (!open) resetting = null }"
  >
    <DialogContent class="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>Reset to default?</DialogTitle>
        <DialogDescription>
          Your text for "{{ resetting ? titles[resetting] : '' }}" and its previous version are deleted.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="resetting = null">Cancel</Button>
        <Button type="button" variant="destructive" @click="handleReset">Reset</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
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
