import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import { pitchRepository } from '@pitches/repository/pitch.repository'
import type { IPitch } from '@pitches/types/IPitch.types'
import { pitchesApi } from '@shared/repository/api'

const pitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p1',
  channelId: 'c1',
  status: 'pending_review',
  revision: 1,
  title: 'Old title',
  revisions: [],
  createdAt: 1,
  timestamp: 5,
  ...over,
})

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })
const stale = { success: false, message: 'Stale', statusCode: 409, data: null }

describe('PitchesStore editing', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('creates a pitch and returns it', async () => {
    const create = vi.spyOn(pitchProvider, 'create').mockResolvedValue(ok(pitch({ id: 'p2' })))
    vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [pitch({ id: 'p2' })] }))
    const store = PitchesStore()

    expect((await store.createPitch('c1', { title: 'New' }))?.id).toBe('p2')
    expect(create).toHaveBeenCalledWith('c1', { title: 'New' })
    expect(store.pitches.map((p) => p.id)).toEqual(['p2'])
  })

  it('keeps the thumbnail link when an update reply has none', async () => {
    const old = pitch({ conceptThumbKey: 'k', conceptThumbUrl: 'https://thumb' })
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(old))
    vi.spyOn(pitchProvider, 'update').mockResolvedValue(ok(pitch({ conceptThumbKey: 'k', title: 'New', timestamp: 6 })))
    const store = PitchesStore()
    await store.fetchPitch('p1')

    expect(await store.updatePitch('p1', { title: 'New', timestamp: 5 })).toBe(true)
    expect(store.selectedPitch?.title).toBe('New')
    expect(store.selectedPitch?.conceptThumbUrl).toBe('https://thumb')
    expect(store.pitches[0]?.conceptThumbUrl).toBe('https://thumb')
  })

  it('reloads the pitch after a stale update, delete or thumbnail request', async () => {
    const get = vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch({ timestamp: 9 })))
    vi.spyOn(pitchProvider, 'update').mockResolvedValue(stale)
    vi.spyOn(pitchProvider, 'remove').mockResolvedValue(stale)
    vi.spyOn(pitchProvider, 'regenerateThumbnail').mockResolvedValue(stale)
    const store = PitchesStore()
    store.selectedPitch = pitch()

    expect(await store.updatePitch('p1', { title: 'New', timestamp: 5 })).toBe(false)
    expect(store.selectedPitch?.timestamp).toBe(9)
    expect(store.error).toBe('Stale')
    expect(await store.deletePitch('p1', 5)).toBe(false)
    expect(await store.regenerateThumbnail('p1', { timestamp: 5 })).toBe(false)
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('removes a deleted pitch and marks a thumbnail job as revising', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch()))
    vi.spyOn(pitchProvider, 'regenerateThumbnail').mockResolvedValue(ok(pitch({ status: 'revising', timestamp: 6 })))
    vi.spyOn(pitchProvider, 'remove').mockResolvedValue(ok(null))
    const store = PitchesStore()
    await store.fetchPitch('p1')

    expect(await store.regenerateThumbnail('p1', { note: 'red', timestamp: 5 })).toBe(true)
    expect(store.selectedPitch?.status).toBe('revising')
    expect(await store.deletePitch('p1', 6)).toBe(true)
    expect(store.pitches).toEqual([])
    expect(store.selectedPitch).toBeNull()
  })

  it('does not select another pitch when refreshing one', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch()))
    const store = PitchesStore()
    store.selectedPitch = pitch({ id: 'p9' })

    await store.refreshPitch('p1')
    expect(store.selectedPitch?.id).toBe('p9')
    expect(store.pitches.map((p) => p.id)).toEqual(['p1'])
  })

  it('calls the pitch routes', async () => {
    const response = { status: 200, data: { message: 'OK', data: null } }
    const post = vi.spyOn(pitchesApi, 'post').mockResolvedValue(response)
    const patch = vi.spyOn(pitchesApi, 'patch').mockResolvedValue(response)
    const del = vi.spyOn(pitchesApi, 'delete').mockResolvedValue(response)

    await pitchRepository.create('c1', { title: 'New' })
    await pitchRepository.update('p1', { summary: null, timestamp: 2 })
    await pitchRepository.remove('p1', 2)
    await pitchRepository.regenerateThumbnail('p1', { timestamp: 2 })

    expect(post).toHaveBeenCalledWith('/channels/c1/pitches', { title: 'New' })
    expect(patch).toHaveBeenCalledWith('/pitches/p1', { summary: null, timestamp: 2 })
    expect(del).toHaveBeenCalledWith('/pitches/p1?timestamp=2')
    expect(post).toHaveBeenCalledWith('/pitches/p1/thumbnail', { timestamp: 2 })
  })

  it('sends visuals only for mixed or clips', async () => {
    const post = vi.spyOn(pitchesApi, 'post').mockResolvedValue({ status: 200, data: { message: 'OK', data: null } })
    const store = PitchesStore()

    await store.approvePitch('p1', 5)
    await store.approvePitch('p1', 5, '', 'images')
    await store.approvePitch('p1', 5, '', 'mixed')
    await store.approvePitch('p1', 5, ' go ', 'clips')

    expect(post.mock.calls).toEqual([
      ['/pitches/p1/approve', { timestamp: 5 }],
      ['/pitches/p1/approve', { timestamp: 5 }],
      ['/pitches/p1/approve', { timestamp: 5, visuals: 'mixed' }],
      ['/pitches/p1/approve', { timestamp: 5, reason: 'go', visuals: 'clips' }],
    ])
  })
})
