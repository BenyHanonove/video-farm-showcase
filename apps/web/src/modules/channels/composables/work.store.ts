import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { buildWorkItems, type IWorkItem } from '@channels/utils/workflow.util'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import type { IPitch, PitchStatus } from '@pitches/types/IPitch.types'
import { productionProvider } from '@production/providers/production.provider'
import type { IVideo, VideoStatus } from '@production/types/IProduction.types'
import type { IProviderResult } from '@shared/providers/base.provider'
import type { ICursorPage } from '@shared/types/IApiResponse.types'
import { extractErrorMessage } from '@shared/utils/extractErrorMessage.util'

const PAGE_LIMIT = 100

const HOME_WAITING_VIDEOS: readonly VideoStatus[] = [
  'awaiting_script_approval',
  'awaiting_approval',
  'approved',
  'failed',
]

const HOME_IN_PROGRESS_VIDEOS: readonly VideoStatus[] = [
  'queued',
  'preparing',
  'rendering',
  'archiving',
  'changes_requested',
]

const HOME_WAITING_PITCHES: readonly PitchStatus[] = ['pending_review', 'failed']
const HOME_IN_PROGRESS_PITCHES: readonly PitchStatus[] = ['generating', 'revising']

type PageResult<TItem> = { ok: true; items: TItem[] } | { ok: false; error: string }

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const byId = new Map<string, T>()
  for (const item of items) byId.set(item.id, item)
  return [...byId.values()]
}

async function fetchAllPages<TItem>(
  fetchPage: (cursor?: string) => Promise<IProviderResult<ICursorPage<TItem>>>,
): Promise<PageResult<TItem>> {
  const items: TItem[] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined

  do {
    try {
      const res = await fetchPage(cursor)
      if (!res.success || !res.data) {
        return { ok: false, error: res.message || 'Failed to load items' }
      }
      items.push(...res.data.items)
      const next = res.data.nextCursor
      if (!next || seenCursors.has(next)) break
      seenCursors.add(next)
      cursor = next
    } catch (err: unknown) {
      return { ok: false, error: extractErrorMessage(err, 'Failed to load items') }
    }
  } while (cursor)

  return { ok: true, items }
}

async function fetchByStatuses<TItem extends { id: string }, TStatus extends string>(
  statuses: readonly TStatus[],
  listFn: (filters: { status: TStatus; limit: number; cursor?: string }) => Promise<IProviderResult<ICursorPage<TItem>>>,
): Promise<PageResult<TItem>> {
  const results = await Promise.all(
    statuses.map((status) =>
      fetchAllPages((cursor) => listFn({ status, limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) })),
    ),
  )
  const failed = results.find((r) => !r.ok)
  if (failed && !failed.ok) return failed
  return { ok: true, items: dedupeById(results.flatMap((r) => (r.ok ? r.items : []))) }
}

function buildWithResolvedTitles(pitches: IPitch[], videos: IVideo[], pitchMap: Map<string, IPitch>): IWorkItem[] {
  const listedIds = new Set(pitches.map((p) => p.id))
  const extraPitches: IPitch[] = []
  for (const video of videos) {
    if (!listedIds.has(video.pitchId)) {
      const resolved = pitchMap.get(video.pitchId)
      if (resolved) {
        extraPitches.push(resolved)
        listedIds.add(resolved.id)
      }
    }
  }
  return buildWorkItems([...pitches, ...extraPitches], videos)
}

/** Store loading complete channel and home work lists with resolved video titles. */
export const WorkStore = defineStore('work', () => {
  const channelItems = ref<IWorkItem[]>([])
  const channelPitches = ref<IPitch[]>([])
  const channelVideos = ref<IVideo[]>([])
  const loadedChannelId = ref<string | null>(null)
  const waiting = ref<IWorkItem[]>([])
  const inProgress = ref<IWorkItem[]>([])
  const loadingHome = ref(false)
  const loadingChannel = ref(false)
  const loading = computed(() => loadingHome.value || loadingChannel.value)
  const error = ref<string | null>(null)

  let channelRequestId = 0
  const pitchCache = new Map<string, IPitch>()

  const resolveVideoPitches = async (videos: IVideo[], listedPitches: IPitch[]): Promise<Map<string, IPitch>> => {
    const byId = new Map<string, IPitch>()
    for (const pitch of listedPitches) {
      pitchCache.set(pitch.id, pitch)
      byId.set(pitch.id, pitch)
    }

    const missingIds = new Set<string>()
    for (const video of videos) {
      if (video.package?.title?.trim()) continue
      if (byId.has(video.pitchId)) continue
      const cached = pitchCache.get(video.pitchId)
      if (cached) {
        byId.set(video.pitchId, cached)
        continue
      }
      missingIds.add(video.pitchId)
    }

    if (missingIds.size > 0) {
      await Promise.all(
        [...missingIds].map(async (pitchId) => {
          try {
            const res = await pitchProvider.getById(pitchId)
            if (res.success && res.data) {
              pitchCache.set(pitchId, res.data)
              byId.set(pitchId, res.data)
            }
          } catch {
            // A failed pitch lookup leaves the fallback untitled label without failing the load
          }
        }),
      )
    }

    return byId
  }

  /** Load all pitches and videos for a single channel across all cursor pages. */
  const loadChannel = async (channelId: string): Promise<boolean> => {
    const reqId = ++channelRequestId
    if (loadedChannelId.value !== channelId) {
      channelPitches.value = []
      channelVideos.value = []
      channelItems.value = []
      loadedChannelId.value = null
    }
    loadingChannel.value = true
    error.value = null
    try {
      const [pitchesRes, videosRes] = await Promise.all([
        fetchAllPages((cursor) =>
          pitchProvider.list({ channelId, limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) }),
        ),
        fetchAllPages((cursor) =>
          productionProvider.listVideos({ channelId, limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) }),
        ),
      ])

      if (reqId !== channelRequestId) return false

      if (!pitchesRes.ok) {
        error.value = pitchesRes.error
        return false
      }
      if (!videosRes.ok) {
        error.value = videosRes.error
        return false
      }

      const pitches = dedupeById(pitchesRes.items)
      const videos = dedupeById(videosRes.items)
      const pitchMap = await resolveVideoPitches(videos, pitches)

      if (reqId !== channelRequestId) return false

      channelPitches.value = pitches
      channelVideos.value = videos
      channelItems.value = buildWithResolvedTitles(pitches, videos, pitchMap)
      loadedChannelId.value = channelId
      return true
    } finally {
      if (reqId === channelRequestId) {
        loadingChannel.value = false
      }
    }
  }

  /** Load waiting and in-progress work items across all non-archived channels for Home. */
  const loadHome = async (): Promise<boolean> => {
    loadingHome.value = true
    error.value = null
    try {
      const [waitingVideosRes, inProgressVideosRes, waitingPitchesRes, inProgressPitchesRes] = await Promise.all([
        fetchByStatuses(HOME_WAITING_VIDEOS, (filters) => productionProvider.listVideos(filters)),
        fetchByStatuses(HOME_IN_PROGRESS_VIDEOS, (filters) => productionProvider.listVideos(filters)),
        fetchByStatuses(HOME_WAITING_PITCHES, (filters) => pitchProvider.list(filters)),
        fetchByStatuses(HOME_IN_PROGRESS_PITCHES, (filters) => pitchProvider.list(filters)),
      ])

      if (
        !waitingVideosRes.ok ||
        !inProgressVideosRes.ok ||
        !waitingPitchesRes.ok ||
        !inProgressPitchesRes.ok
      ) {
        const failed = [waitingVideosRes, inProgressVideosRes, waitingPitchesRes, inProgressPitchesRes].find(
          (r) => !r.ok,
        )
        error.value = failed && !failed.ok ? failed.error : 'Failed to load work'
        return false
      }

      const channelsStore = ChannelsStore()
      const archivedIds = new Set(channelsStore.archivedChannels.map((c) => c.id))
      const isActiveChannel = (item: { channelId: string }) =>
        !archivedIds.has(item.channelId) && channelsStore.get(item.channelId)?.status !== 'archived'

      const waitingVideos = waitingVideosRes.items.filter(isActiveChannel)
      const inProgressVideos = inProgressVideosRes.items.filter(isActiveChannel)
      const waitingPitches = waitingPitchesRes.items.filter(isActiveChannel)
      const inProgressPitches = inProgressPitchesRes.items.filter(isActiveChannel)

      const pitchMap = await resolveVideoPitches(
        [...waitingVideos, ...inProgressVideos],
        [...waitingPitches, ...inProgressPitches],
      )

      waiting.value = buildWithResolvedTitles(waitingPitches, waitingVideos, pitchMap)
      inProgress.value = buildWithResolvedTitles(inProgressPitches, inProgressVideos, pitchMap)
      return true
    } finally {
      loadingHome.value = false
    }
  }

  return {
    channelItems,
    channelPitches,
    channelVideos,
    loadedChannelId,
    waiting,
    inProgress,
    loading,
    loadingHome,
    loadingChannel,
    error,
    loadChannel,
    loadHome,
  }
})
