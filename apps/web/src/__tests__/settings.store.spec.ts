import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { SettingsStore } from '@settings/composables/settings.store'
import { settingsProvider } from '@settings/providers/settings.provider'

describe('SettingsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('updates keyStatus after saving OpenRouter key without retaining raw key in state', async () => {
    vi.spyOn(settingsProvider, 'saveKey').mockResolvedValue({
      success: true,
      message: 'Saved',
      statusCode: 200,
      data: { hasOpenRouterKey: true },
    })
    vi.spyOn(settingsProvider, 'getKeyStatus').mockResolvedValue({
      success: true,
      message: 'OK',
      statusCode: 200,
      data: { configured: true, usageUsd: 1.25, limitUsd: 50, remainingUsd: 48.75 },
    })

    const store = SettingsStore()
    const ok = await store.saveOpenRouterKey('sk-or-v1-secret-value')

    expect(ok).toBe(true)
    expect(store.keyStatus).toEqual({
      configured: true,
      usageUsd: 1.25,
      limitUsd: 50,
      remainingUsd: 48.75,
    })
    expect(JSON.stringify(store.$state)).not.toContain('sk-or-v1-secret-value')
  })
})
