import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { PromptsStore } from '@prompts/composables/prompts.store'
import { promptProvider } from '@prompts/providers/prompt.provider'
import { promptRepository } from '@prompts/repository/prompt.repository'
import type { IPrompt } from '@prompts/types/IPrompt.types'
import { channelsApi } from '@shared/repository/api'

const prompt = (over: Partial<IPrompt> = {}): IPrompt => ({
  key: 'pitch',
  template: 'Pitch well',
  defaultTemplate: 'Pitch well',
  custom: false,
  ...over,
})
const custom = prompt({ template: 'Mine', custom: true, previous: 'Older', version: 2, timestamp: 9 })

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })
const fail = (statusCode: number, message: string) => ({ success: false, message, statusCode, data: null })

const loaded = async (...prompts: IPrompt[]) => {
  vi.spyOn(promptProvider, 'list').mockResolvedValue(ok(prompts))
  const store = PromptsStore()
  await store.fetchPrompts()
  return store
}

describe('PromptsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('keeps the server order and reports a failed list', async () => {
    const store = await loaded(prompt({ key: 'research' }), prompt({ key: 'bible' }))
    expect(store.prompts.map((p) => p.key)).toEqual(['research', 'bible'])

    vi.spyOn(promptProvider, 'list').mockResolvedValue(fail(500, 'Down'))
    expect(await store.fetchPrompts()).toBe(false)
    expect(store.error).toBe('Down')
    expect(store.prompts).toHaveLength(2)
  })

  it('allows saving only a changed text of 1 to 8000 characters', async () => {
    const store = await loaded(prompt())

    expect(store.canSave('pitch', 'Pitch well')).toBe(false)
    expect(store.canSave('pitch', '  Pitch well\n')).toBe(false)
    expect(store.canSave('pitch', '   ')).toBe(false)
    expect(store.canSave('pitch', 'a'.repeat(8001))).toBe(false)
    expect(store.canSave('pitch', 'a'.repeat(8000))).toBe(true)
    expect(store.canSave('bible', 'New')).toBe(false)
  })

  it('saves without a timestamp for a default and with it for an own text', async () => {
    const save = vi.spyOn(promptProvider, 'save').mockResolvedValue(ok(custom))
    const store = await loaded(prompt())

    expect(await store.savePrompt('pitch', ' Mine ')).toBe(true)
    expect(save).toHaveBeenLastCalledWith('pitch', { template: 'Mine' })
    expect(store.prompts[0]).toEqual(custom)

    expect(await store.savePrompt('pitch', 'Newer')).toBe(true)
    expect(save).toHaveBeenLastCalledWith('pitch', { template: 'Newer', timestamp: 9 })
  })

  it('does not send an unchanged text', async () => {
    const save = vi.spyOn(promptProvider, 'save')
    const store = await loaded(custom)

    expect(await store.savePrompt('pitch', 'Mine')).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('restores the previous text', async () => {
    const save = vi.spyOn(promptProvider, 'save').mockResolvedValue(ok(custom))
    const store = await loaded(custom)

    expect(await store.restorePrevious('pitch')).toBe(true)
    expect(save).toHaveBeenCalledWith('pitch', { template: 'Older', timestamp: 9 })
  })

  it('has nothing to restore before a second save', async () => {
    const save = vi.spyOn(promptProvider, 'save')
    const store = await loaded(prompt())

    expect(await store.restorePrevious('pitch')).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('resets to the default', async () => {
    vi.spyOn(promptProvider, 'reset').mockResolvedValue(ok(prompt()))
    const store = await loaded(custom)

    expect(await store.resetPrompt('pitch')).toBe(true)
    expect(store.prompts[0]).toEqual(prompt())
  })

  it('reloads on a stale save and keeps the message', async () => {
    vi.spyOn(promptProvider, 'save').mockResolvedValue(fail(409, 'Stale'))
    const store = await loaded(custom)
    vi.spyOn(promptProvider, 'list').mockResolvedValue(ok([{ ...custom, timestamp: 12 }]))

    expect(await store.savePrompt('pitch', 'Newer')).toBe(false)
    expect(store.prompts[0]?.timestamp).toBe(12)
    expect(store.error).toBe('Stale')
  })

  it('ignores a second change while one is in flight', async () => {
    const save = vi.spyOn(promptProvider, 'save').mockResolvedValue(ok(custom))
    const store = await loaded(custom)

    const first = store.restorePrevious('pitch')
    expect(store.saving).toBe(true)
    expect(await store.restorePrevious('pitch')).toBe(false)
    await first
    expect(save).toHaveBeenCalledTimes(1)
    expect(store.saving).toBe(false)
  })

  it('calls the prompt routes', async () => {
    const response = { status: 200, data: { message: 'OK', data: null } }
    const get = vi.spyOn(channelsApi, 'get').mockResolvedValue(response)
    const put = vi.spyOn(channelsApi, 'put').mockResolvedValue(response)
    const del = vi.spyOn(channelsApi, 'delete').mockResolvedValue(response)

    await promptRepository.list()
    await promptRepository.save('chat', { template: 'x', timestamp: 2 })
    await promptRepository.reset('chat')

    expect(get).toHaveBeenCalledWith('/prompts', { params: undefined })
    expect(put).toHaveBeenCalledWith('/prompts/chat', { template: 'x', timestamp: 2 })
    expect(del).toHaveBeenCalledWith('/prompts/chat')
  })
})
