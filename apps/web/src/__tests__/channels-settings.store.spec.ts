import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ChannelsStore } from '@channels/composables/channels.store'
import { channelProvider } from '@channels/providers/channel.provider'
import { channelRepository } from '@channels/repository/channel.repository'
import { buildChannelPatch } from '@channels/utils/channelPatch.util'
import type { IChannel } from '@channels/types/IChannel.types'
import { channelsApi } from '@shared/repository/api'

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
const conflict = { success: false, message: 'Stale channel', statusCode: 409, data: null }

describe('ChannelsStore settings', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('saves a patch and keeps the returned channel', async () => {
    const update = vi.spyOn(channelProvider, 'update').mockResolvedValue(ok(channel({ name: 'New', timestamp: 6 })))
    const store = ChannelsStore()

    expect(await store.updateChannel('c1', { name: 'New', timestamp: 5 })).toBe(true)
    expect(update).toHaveBeenCalledWith('c1', { name: 'New', timestamp: 5 })
    expect(store.selectedChannel?.name).toBe('New')
    expect(store.get('c1')?.timestamp).toBe(6)
  })

  it('reloads the channel on a conflict and keeps the server message', async () => {
    vi.spyOn(channelProvider, 'update').mockResolvedValue(conflict)
    vi.spyOn(channelProvider, 'getById').mockResolvedValue(ok(channel({ timestamp: 9 })))
    const store = ChannelsStore()

    expect(await store.updateChannel('c1', { name: 'New', timestamp: 5 })).toBe(false)
    expect(store.selectedChannel?.timestamp).toBe(9)
    expect(store.error).toBe('Stale channel')
  })

  it('drops an archived channel from the list and brings it back on unarchive', async () => {
    const setStatus = vi
      .spyOn(channelProvider, 'setStatus')
      .mockResolvedValueOnce(ok(channel({ status: 'archived' })))
      .mockResolvedValueOnce(ok(channel({ status: 'active' })))
    vi.spyOn(channelProvider, 'list').mockImplementation(async (archived) => ok(archived ? [] : [channel()]))
    const store = ChannelsStore()
    await store.fetchChannels()

    await store.setChannelStatus('c1', 'archive', 5)
    expect(store.channels).toEqual([])
    expect(store.selectedChannel?.status).toBe('archived')
    expect(setStatus).toHaveBeenLastCalledWith('c1', 'archive', 5)

    store.archivedChannels = [channel({ status: 'archived' })]
    await store.setChannelStatus('c1', 'unarchive', 5)
    expect(store.archivedChannels).toEqual([])
    expect(store.channels.map((c) => c.id)).toEqual(['c1'])
  })

  it('does not list an archived channel opened by id', async () => {
    vi.spyOn(channelProvider, 'getById').mockResolvedValue(ok(channel({ status: 'archived' })))
    const store = ChannelsStore()

    await store.fetchChannel('c1')
    expect(store.channels).toEqual([])
    expect(store.selectedChannel?.id).toBe('c1')
  })

  it('keeps archived names resolvable without listing them', async () => {
    vi.spyOn(channelProvider, 'list').mockImplementation(async (archived) =>
      ok(archived ? [channel({ id: 'old', name: 'Old', status: 'archived' })] : [channel()]),
    )
    vi.spyOn(channelProvider, 'setStatus').mockResolvedValue(ok(channel({ status: 'archived' })))
    const store = ChannelsStore()
    await store.fetchChannels()

    expect(store.get('old')?.name).toBe('Old')
    expect(store.channels.map((c) => c.id)).toEqual(['c1'])

    await store.setChannelStatus('c1', 'archive', 5)
    expect(store.channels).toEqual([])
    expect(store.get('c1')?.name).toBe('History')
  })

  it('loads archived channels separately', async () => {
    const list = vi.spyOn(channelProvider, 'list').mockResolvedValue(ok([channel({ status: 'archived' })]))
    const store = ChannelsStore()

    expect(await store.fetchArchivedChannels()).toBe(true)
    expect(list).toHaveBeenCalledWith(true)
    expect(store.archivedChannels).toHaveLength(1)
    expect(store.channels).toEqual([])
  })
})

describe('channel requests', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('uses PATCH, the status action path and the archived filter', async () => {
    const response = { status: 200, data: { message: 'OK', data: null } }
    const patch = vi.spyOn(channelsApi, 'patch').mockResolvedValue(response)
    const post = vi.spyOn(channelsApi, 'post').mockResolvedValue(response)
    const get = vi.spyOn(channelsApi, 'get').mockResolvedValue(response)

    await channelRepository.update('c1', { name: 'New', timestamp: 5 })
    await channelRepository.setStatus('c1', 'pause', 5)
    await channelRepository.list(true)

    expect(patch).toHaveBeenCalledWith('/channels/c1', { name: 'New', timestamp: 5 })
    expect(post).toHaveBeenCalledWith('/channels/c1/pause', { timestamp: 5 })
    expect(get).toHaveBeenCalledWith('/channels', { params: { archived: true } })
  })
})

describe('buildChannelPatch', () => {
  const form = { name: 'History', nicheSeed: 'seed', artStyleId: null }

  it('sends only what changed, with the timestamp', () => {
    expect(buildChannelPatch(channel(), form, [])).toBeNull()
    expect(buildChannelPatch(channel(), { ...form, name: ' New ' }, [])).toEqual({ name: 'New', timestamp: 5 })
    expect(buildChannelPatch(channel(), { ...form, artStyleId: 's1' }, ['s1'])).toEqual({
      defaultArtStyleId: 's1',
      timestamp: 5,
    })
  })

  it('clears a chosen style with null and leaves an unresolved one alone', () => {
    const styled = channel({ defaultArtStyleId: 's1' })
    expect(buildChannelPatch(styled, form, ['s1'])).toEqual({ defaultArtStyleId: null, timestamp: 5 })
    expect(buildChannelPatch(styled, form, [])).toBeNull()
  })
})
