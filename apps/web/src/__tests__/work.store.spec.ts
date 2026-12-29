import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import type { IChannel } from '@channels/types/IChannel.types'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import type { IPitch, PitchStatus } from '@pitches/types/IPitch.types'
import { ProductionStore } from '@production/composables/production.store'
import { productionProvider } from '@production/providers/production.provider'
import type { IVideo, IVideoPackage, VideoStatus } from '@production/types/IProduction.types'

const pitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p1',
  channelId: 'c1',
  status: 'pending_review',
  revision: 1,
  title: 'Lost Keeper',
  revisions: [],
  createdAt: 1_700_000_000_000,
  timestamp: 1_700_000_000_100,
  ...over,
})

const pkg = (over: Partial<IVideoPackage> = {}): IVideoPackage => ({
  title: 'Final Video',
  description: 'Desc',
  tags: [],
  thumbKey: 'thumb.png',
  thumbText: 'HOOK',
  ...over,
})

const video = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'v1',
  channelId: 'c1',
  pitchId: 'p1',
  status: 'preparing',
  steps: {},
  costEntries: [],
  totalCostUsd: 0,
  reviewComments: [],
  createdAt: 1_700_000_000_000,
  timestamp: 1_700_000_000_200,
  ...over,
})

const channel = (over: Partial<IChannel> = {}): IChannel => ({
  id: 'c1',
  name: 'History',
  language: 'en',
  nicheSeed: 'seed',
  status: 'active',
  bibleStatus: 'approved',
  youtubeLinked: false,
  createdAt: 1,
  timestamp: 5,
  ...over,
})

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })
const fail = (message = 'Request failed', statusCode = 500) => ({
  success: false,
  message,
  statusCode,
  data: null,
})

describe('WorkStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('follows every page', async () => {
    const listPitches = vi
      .spyOn(pitchProvider, 'list')
      .mockResolvedValueOnce(ok({ items: [pitch({ id: 'p1', status: 'pending_review', timestamp: 300 })], nextCursor: 'pc2' }))
      .mockResolvedValueOnce(ok({ items: [pitch({ id: 'p2', status: 'approved', timestamp: 100 })] }))

    const listVideos = vi
      .spyOn(productionProvider, 'listVideos')
      .mockResolvedValueOnce(
        ok({
          items: [video({ id: 'v1', pitchId: 'p_other1', package: pkg({ title: 'First' }), timestamp: 200 })],
          nextCursor: 'c2',
        }),
      )
      .mockResolvedValueOnce(
        ok({
          items: [video({ id: 'v2', pitchId: 'p_other2', package: pkg({ title: 'Second' }), timestamp: 400 })],
        }),
      )

    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(fail('Not found', 404))

    const store = WorkStore()
    expect(await store.loadChannel('c1')).toBe(true)

    expect(listPitches).toHaveBeenNthCalledWith(1, { channelId: 'c1', limit: 100 })
    expect(listPitches).toHaveBeenNthCalledWith(2, { channelId: 'c1', limit: 100, cursor: 'pc2' })
    expect(listVideos).toHaveBeenNthCalledWith(1, { channelId: 'c1', limit: 100 })
    expect(listVideos).toHaveBeenNthCalledWith(2, { channelId: 'c1', limit: 100, cursor: 'c2' })

    expect(store.channelPitches.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(store.channelVideos.map((v) => v.id)).toEqual(['v1', 'v2'])
    expect(store.channelItems.map((item) => item.key)).toEqual(['video:v2', 'idea:p1', 'video:v1', 'idea:p2'])
    expect(PitchesStore().pitches).toEqual([])
    expect(ProductionStore().videos).toEqual([])
  })

  it("takes a building video's title from its idea", async () => {
    vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
    vi.spyOn(productionProvider, 'listVideos').mockImplementation(async (filters) => {
      if (filters?.status === 'preparing' || !filters?.status) {
        return ok({
          items: [video({ id: 'v1', pitchId: 'p1', status: 'preparing', package: undefined })],
        })
      }
      return ok({ items: [] })
    })
    const getById = vi
      .spyOn(pitchProvider, 'getById')
      .mockResolvedValue(ok(pitch({ id: 'p1', status: 'approved', title: 'Lost Keeper' })))

    const store = WorkStore()
    expect(await store.loadHome()).toBe(true)
    expect(store.inProgress[0]?.title).toBe('Lost Keeper')
    expect(getById).toHaveBeenCalledTimes(1)
    expect(getById).toHaveBeenCalledWith('p1')

    // Cached across loads
    expect(await store.loadChannel('c1')).toBe(true)
    expect(store.channelItems[0]?.title).toBe('Lost Keeper')
    expect(getById).toHaveBeenCalledTimes(1)
  })

  it('keeps an untitled name when the idea cannot be fetched', async () => {
    vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
    vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(
      ok({
        items: [video({ id: 'v1', pitchId: 'p_missing', status: 'preparing', package: undefined })],
      }),
    )
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(fail('Missing pitch', 404))

    const store = WorkStore()
    expect(await store.loadChannel('c1')).toBe(true)
    expect(store.error).toBeNull()
    expect(store.channelItems).toHaveLength(1)
    expect(store.channelItems[0]?.title).toMatch(/^Untitled video, /)
  })

  it('reports a failed query and keeps the previous list', async () => {
    const listPitches = vi.spyOn(pitchProvider, 'list').mockImplementation(async (filters) => {
      if (filters?.status === 'pending_review') {
        return ok({ items: [pitch({ id: 'p1', status: 'pending_review', timestamp: 200 })] })
      }
      return ok({ items: [] })
    })
    const listVideos = vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))

    const store = WorkStore()
    expect(await store.loadHome()).toBe(true)
    expect(store.waiting.map((i) => i.key)).toEqual(['idea:p1'])

    listPitches.mockResolvedValue(ok({ items: [] }))
    listVideos.mockImplementation(async (filters) => {
      if (filters?.status === 'approved') return fail('Production service down', 503)
      return ok({ items: [] })
    })

    expect(await store.loadHome()).toBe(false)
    expect(store.error).toBe('Production service down')
    expect(store.loading).toBe(false)
    expect(store.waiting.map((i) => i.key)).toEqual(['idea:p1'])
  })

  it('drops items of archived channels from home', async () => {
    const channelsStore = ChannelsStore()
    channelsStore.archivedChannels = [channel({ id: 'c_archived', status: 'archived' })]

    vi.spyOn(pitchProvider, 'list').mockImplementation(async (filters) => {
      if (filters?.status === 'pending_review') {
        return ok({
          items: [
            pitch({ id: 'p_live', channelId: 'c1', status: 'pending_review', timestamp: 300 }),
            pitch({ id: 'p_old', channelId: 'c_archived', status: 'pending_review', timestamp: 400 }),
          ],
        })
      }
      if (filters?.status === 'generating') {
        return ok({
          items: [pitch({ id: 'p_arch_gen', channelId: 'c_archived', status: 'generating', timestamp: 500 })],
        })
      }
      return ok({ items: [] })
    })

    vi.spyOn(productionProvider, 'listVideos').mockImplementation(async (filters) => {
      if (filters?.status === 'awaiting_approval') {
        return ok({
          items: [
            video({
              id: 'v_live',
              channelId: 'c1',
              pitchId: 'p_v1',
              status: 'awaiting_approval',
              package: pkg({ title: 'Live' }),
              timestamp: 200,
            }),
            video({
              id: 'v_old',
              channelId: 'c_archived',
              pitchId: 'p_v2',
              status: 'awaiting_approval',
              package: undefined,
              timestamp: 250,
            }),
          ],
        })
      }
      if (filters?.status === 'rendering') {
        return ok({
          items: [
            video({ id: 'v_run', channelId: 'c1', pitchId: 'p_v3', status: 'rendering', package: pkg({ title: 'Rendering' }) }),
          ],
        })
      }
      return ok({ items: [] })
    })

    const getById = vi.spyOn(pitchProvider, 'getById').mockResolvedValue(fail('Should not fetch archived', 404))

    const store = WorkStore()
    expect(await store.loadHome()).toBe(true)

    expect(store.waiting.map((i) => i.key)).toEqual(['idea:p_live', 'video:v_live'])
    expect(store.inProgress.map((i) => i.key)).toEqual(['video:v_run'])
    expect(getById).not.toHaveBeenCalled()
  })

  it('queries all waiting and in-progress home statuses with limit 100 and cursor pagination', async () => {
    const pitchCalls: Array<{ status?: PitchStatus; limit?: number; cursor?: string }> = []
    const videoCalls: Array<{ status?: VideoStatus; limit?: number; cursor?: string }> = []

    vi.spyOn(pitchProvider, 'list').mockImplementation(async (filters) => {
      pitchCalls.push({ status: filters?.status, limit: filters?.limit, cursor: filters?.cursor })
      if (filters?.status === 'failed' && !filters.cursor) {
        return ok({ items: [pitch({ id: 'p_fail_1', status: 'failed', timestamp: 100 })], nextCursor: 'pf2' })
      }
      if (filters?.status === 'failed' && filters.cursor === 'pf2') {
        return ok({ items: [pitch({ id: 'p_fail_2', status: 'failed', timestamp: 200 })] })
      }
      return ok({ items: [] })
    })

    vi.spyOn(productionProvider, 'listVideos').mockImplementation(async (filters) => {
      videoCalls.push({ status: filters?.status, limit: filters?.limit, cursor: filters?.cursor })
      return ok({ items: [] })
    })

    const store = WorkStore()
    expect(await store.loadHome()).toBe(true)

    expect(new Set(pitchCalls.map((c) => c.status))).toEqual(
      new Set(['pending_review', 'failed', 'generating', 'revising']),
    )
    expect(pitchCalls.every((c) => c.limit === 100)).toBe(true)

    expect(new Set(videoCalls.map((c) => c.status))).toEqual(
      new Set([
        'awaiting_script_approval',
        'awaiting_approval',
        'approved',
        'failed',
        'queued',
        'preparing',
        'rendering',
        'archiving',
        'changes_requested',
      ]),
    )
    expect(videoCalls.every((c) => c.limit === 100)).toBe(true)
    expect(store.waiting.map((i) => i.key)).toEqual(['idea:p_fail_2', 'idea:p_fail_1'])
  })

  it('fetches each missing pitchId once per batch and keeps channel lists on failure', async () => {
    const listPitches = vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
    const listVideos = vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(
      ok({
        items: [
          video({ id: 'v1', pitchId: 'p_shared', package: undefined, timestamp: 200 }),
          video({ id: 'v2', pitchId: 'p_shared', package: undefined, timestamp: 100 }),
        ],
      }),
    )
    const getById = vi
      .spyOn(pitchProvider, 'getById')
      .mockResolvedValue(ok(pitch({ id: 'p_shared', status: 'approved', title: 'Shared Title' })))

    const store = WorkStore()
    expect(await store.loadChannel('c1')).toBe(true)
    expect(getById).toHaveBeenCalledTimes(1)
    expect(store.channelItems.map((i) => i.title)).toEqual(['Shared Title', 'Shared Title'])

    listPitches.mockResolvedValue(fail('Pitches offline', 503))
    listVideos.mockResolvedValue(ok({ items: [] }))

    expect(await store.loadChannel('c1')).toBe(false)
    expect(store.error).toBe('Pitches offline')
    expect(store.channelItems.map((i) => i.key)).toEqual(['video:v1', 'video:v2'])
    expect(store.channelVideos.map((v) => v.id)).toEqual(['v1', 'v2'])
  })

  it('clears previous channel data on switch and discards stale responses', async () => {
    const store = WorkStore()

    let resolveC1!: (value: ReturnType<typeof ok<{ items: IPitch[] }>>) => void
    const c1Promise = new Promise<ReturnType<typeof ok<{ items: IPitch[] }>>>((resolve) => {
      resolveC1 = resolve
    })

    vi.spyOn(pitchProvider, 'list').mockImplementation((filters) => {
      if (filters?.channelId === 'c1') return c1Promise
      if (filters?.channelId === 'c2') {
        return Promise.resolve(ok({ items: [pitch({ id: 'p2', channelId: 'c2', title: 'Channel 2 Idea' })] }))
      }
      return Promise.resolve(ok({ items: [] }))
    })
    vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))

    const first = store.loadChannel('c1')
    const second = store.loadChannel('c2')

    expect(await second).toBe(true)
    expect(store.loadedChannelId).toBe('c2')
    expect(store.channelPitches.map((p) => p.id)).toEqual(['p2'])

    resolveC1(ok({ items: [pitch({ id: 'p1', channelId: 'c1', title: 'Stale C1 Idea' })] }))
    expect(await first).toBe(false)
    expect(store.loadedChannelId).toBe('c2')
    expect(store.channelPitches.map((p) => p.id)).toEqual(['p2'])
  })

  it('tracks loadingHome and loadingChannel separately with combined loading computed', async () => {
    const store = WorkStore()
    let resolveHome!: () => void
    const homePromise = new Promise<void>((resolve) => {
      resolveHome = resolve
    })

    vi.spyOn(pitchProvider, 'list').mockImplementation(async (filters) => {
      if (!filters?.channelId) {
        await homePromise
      }
      return ok({ items: [] })
    })
    vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))

    const homeLoad = store.loadHome()
    expect(store.loadingHome).toBe(true)
    expect(store.loadingChannel).toBe(false)
    expect(store.loading).toBe(true)

    expect(await store.loadChannel('c1')).toBe(true)
    expect(store.loadingChannel).toBe(false)
    expect(store.loadingHome).toBe(true)
    expect(store.loading).toBe(true)

    resolveHome()
    expect(await homeLoad).toBe(true)
    expect(store.loadingHome).toBe(false)
    expect(store.loading).toBe(false)
  })
})
