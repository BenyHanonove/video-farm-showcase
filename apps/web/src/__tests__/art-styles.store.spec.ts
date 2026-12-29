import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import { artStyleProvider } from '@art-styles/providers/artStyle.provider'
import { artStyleRepository } from '@art-styles/repository/artStyle.repository'
import type { IArtStyle } from '@art-styles/types/IArtStyle.types'
import { apiClient } from '@shared/repository/api'

const style = (over: Partial<IArtStyle> = {}): IArtStyle => ({
  id: 's1',
  name: 'Ink',
  basePrompt: 'ink drawing',
  palette: [],
  aspectRatio: '16:9',
  createdAt: 1,
  timestamp: 2,
  ...over,
})

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })

describe('ArtStylesStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('lists styles by name and adds, updates and removes them', async () => {
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(ok([style({ id: 's2', name: 'Watercolor' }), style()]))
    vi.spyOn(artStyleProvider, 'create').mockResolvedValue(ok(style({ id: 's3', name: 'Clay' })))
    vi.spyOn(artStyleProvider, 'update').mockResolvedValue(ok(style({ name: 'Ink 2', timestamp: 3 })))
    vi.spyOn(artStyleProvider, 'remove').mockResolvedValue(ok(null))
    const store = ArtStylesStore()

    await store.fetchStyles()
    expect(store.styles.map((s) => s.name)).toEqual(['Ink', 'Watercolor'])
    expect(await store.createStyle({ name: 'Clay', basePrompt: 'clay' })).toBe(true)
    expect(await store.updateStyle('s1', { name: 'Ink 2', timestamp: 2 })).toBe(true)
    expect(await store.deleteStyle('s2')).toBe(true)
    expect(store.styles.map((s) => s.name)).toEqual(['Clay', 'Ink 2'])
  })

  it('keeps a style in use and shows the channels named by the server', async () => {
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(ok([style()]))
    vi.spyOn(artStyleProvider, 'remove').mockResolvedValue({
      success: false,
      message: 'Used by: History',
      statusCode: 409,
      data: null,
    })
    const store = ArtStylesStore()
    await store.fetchStyles()

    expect(await store.deleteStyle('s1')).toBe(false)
    expect(store.styles).toHaveLength(1)
    expect(store.error).toBe('Used by: History')
  })

  it('reloads on a stale update', async () => {
    vi.spyOn(artStyleProvider, 'update').mockResolvedValue({
      success: false,
      message: 'Stale',
      statusCode: 409,
      data: null,
    })
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(ok([style({ timestamp: 7 })]))
    const store = ArtStylesStore()

    expect(await store.updateStyle('s1', { name: 'X', timestamp: 2 })).toBe(false)
    expect(store.styles[0]?.timestamp).toBe(7)
    expect(store.error).toBe('Stale')
  })

  it('calls the art style routes', async () => {
    const response = { status: 200, data: { message: 'OK', data: null } }
    const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue(response)
    const del = vi.spyOn(apiClient, 'delete').mockResolvedValue(response)

    await artStyleRepository.update('s1', { negativePrompt: null, timestamp: 2 })
    await artStyleRepository.remove('s1')

    expect(patch).toHaveBeenCalledWith('/art-styles/s1', { negativePrompt: null, timestamp: 2 })
    expect(del).toHaveBeenCalledWith('/art-styles/s1')
  })
})
