import { defineStore } from 'pinia'
import { ref } from 'vue'
import { promptProvider } from '@prompts/providers/prompt.provider'
import type { IPrompt, PromptKey } from '@prompts/types/IPrompt.types'
import type { IProviderResult } from '@shared/providers/base.provider'

export const PROMPT_MAX_LENGTH = 8000

export const PromptsStore = defineStore('prompts', () => {
  // In the server's order
  const prompts = ref<IPrompt[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)

  const find = (key: PromptKey) => prompts.value.find((p) => p.key === key)

  const fetchPrompts = async () => {
    loading.value = true
    error.value = null
    const res = await promptProvider.list()
    loading.value = false
    if (!res.success || !res.data) {
      error.value = res.message
      return false
    }
    prompts.value = res.data
    return true
  }

  // The server trims, and saving the same text again would overwrite `previous` with it
  const canSave = (key: PromptKey, draft: string) => {
    const current = find(key)
    const text = draft.trim()
    return !!current && !!text && text.length <= PROMPT_MAX_LENGTH && text !== current.template.trim()
  }

  // One change at a time: a second one would carry a stale timestamp
  const change = async (request: () => Promise<IProviderResult<IPrompt | null>>) => {
    saving.value = true
    error.value = null
    const res = await request()
    if (!res.success || !res.data) {
      // A conflict means our copy is stale
      if (res.statusCode === 409) await fetchPrompts()
      error.value = res.message
      saving.value = false
      return false
    }
    const saved = res.data
    prompts.value = prompts.value.map((p) => (p.key === saved.key ? saved : p))
    saving.value = false
    return true
  }

  const savePrompt = async (key: PromptKey, draft: string) => {
    if (saving.value || !canSave(key, draft)) return false
    const timestamp = find(key)?.timestamp
    return change(() =>
      promptProvider.save(key, {
        template: draft.trim(),
        ...(timestamp === undefined ? {} : { timestamp }),
      }),
    )
  }

  // The server swaps the two texts, so this can be repeated
  const restorePrevious = async (key: PromptKey) => {
    const previous = find(key)?.previous
    return previous === undefined ? false : savePrompt(key, previous)
  }

  const resetPrompt = async (key: PromptKey) => {
    if (saving.value) return false
    return change(() => promptProvider.reset(key))
  }

  return { prompts, loading, saving, error, canSave, fetchPrompts, savePrompt, restorePrevious, resetPrompt }
})
