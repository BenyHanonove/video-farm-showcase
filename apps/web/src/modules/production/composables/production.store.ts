import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { createEntityStore } from '../../../config/store/utils/createEntityStore.util'
import { productionProvider } from '@production/providers/production.provider'
import {
  ACTIVE_VIDEO_STATUSES,
  type ChangeScope,
  type ICostsSummary,
  type IRenderFleetStatus,
  type IVideo,
  type IVideoListFilters,
  type ResumableStep,
} from '@production/types/IProduction.types'

export const ProductionStore = defineStore('production', () => {
  const { data: videos, loading, error, set, append, update, setLoading, setError, reset } =
    createEntityStore<IVideo>((a, b) => b.createdAt - a.createdAt)

  const nextCursor = ref<string | undefined>(undefined)
  const selectedVideo = ref<IVideo | null>(null)
  const filters = ref<IVideoListFilters>({})
  const costs = ref<ICostsSummary | null>(null)
  const renderFleet = ref<IRenderFleetStatus | null>(null)
  const loadingDetail = ref(false)
  const loadingCosts = ref(false)
  const loadingFleet = ref(false)

  const hasActiveVideos = computed(() =>
    videos.value.some((v) => ACTIVE_VIDEO_STATUSES.has(v.status)),
  )

  const fetchVideos = async (opts?: IVideoListFilters, loadMore = false) => {
    setLoading(true)
    setError(null)
    const activeFilters = opts ?? filters.value
    filters.value = activeFilters

    const res = await productionProvider.listVideos({
      ...activeFilters,
      cursor: loadMore ? nextCursor.value : undefined,
    })
    setLoading(false)

    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }

    if (loadMore) {
      append(res.data.items)
    } else {
      set(res.data.items)
    }
    nextCursor.value = res.data.nextCursor
    return true
  }

  const fetchVideo = async (id: string) => {
    loadingDetail.value = true
    setError(null)
    const res = await productionProvider.getVideo(id)
    loadingDetail.value = false
    if (!res.success || !res.data) {
      setError(res.message)
      return null
    }
    selectedVideo.value = res.data
    update(res.data)
    return res.data
  }

  // A background reload of one video: it selects nothing and leaves the error on screen
  const refreshVideo = async (id: string) => {
    const res = await productionProvider.getVideo(id)
    if (!res.success || !res.data) return null
    if (videos.value.some((v) => v.id === id)) update(res.data)
    if (selectedVideo.value?.id === id) selectedVideo.value = res.data
    return res.data
  }

  const rerenderVideo = async (id: string, timestamp: number) => {
    setError(null)
    const res = await productionProvider.rerender(id, timestamp)
    // A refusal usually means the copy on screen is old
    await refreshVideo(id)
    if (!res.success) {
      setError(res.message)
      return false
    }
    return true
  }

  const approveVideo = async (id: string, timestamp: number, reason?: string) => {
    setError(null)
    const res = await productionProvider.approveVideo(id, timestamp, reason)
    if (!res.success) {
      setError(res.message)
      return false
    }
    if (res.data) {
      selectedVideo.value = res.data
      update(res.data)
    }
    return true
  }

  const requestChanges = async (id: string, text: string, scope: ChangeScope, timestamp: number) => {
    setError(null)
    const res = await productionProvider.requestChanges(id, text, scope, timestamp)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchVideo(id)
    return true
  }

  const rejectVideo = async (id: string, timestamp: number, reason?: string) => {
    setError(null)
    const res = await productionProvider.rejectVideo(id, timestamp, reason)
    if (!res.success) {
      setError(res.message)
      return false
    }
    if (res.data) {
      selectedVideo.value = res.data
      update(res.data)
    }
    return true
  }

  const retryVideo = async (id: string, resumeFrom?: ResumableStep) => {
    setError(null)
    const res = await productionProvider.retryVideo(id, resumeFrom)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchVideo(id)
    return true
  }

  const markPublished = async (id: string, youtubeVideoId: string, timestamp: number) => {
    setError(null)
    const res = await productionProvider.markPublished(id, youtubeVideoId, timestamp)
    if (!res.success) {
      setError(res.message)
      return false
    }
    if (res.data) {
      selectedVideo.value = res.data
      update(res.data)
    }
    return true
  }

  // Starts the upload job; the Drive link appears on the video later
  const archiveVideo = async (id: string) => {
    setError(null)
    const res = await productionProvider.archiveVideo(id)
    if (!res.success) {
      setError(res.message)
      return false
    }
    return true
  }

  const fetchCosts = async (params?: { channelId?: string; from?: number; to?: number }) => {
    loadingCosts.value = true
    setError(null)
    const res = await productionProvider.getCosts(params)
    loadingCosts.value = false
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    costs.value = res.data
    return true
  }

  const fetchRenderFleet = async () => {
    loadingFleet.value = true
    setError(null)
    const res = await productionProvider.getRenderFleet()
    loadingFleet.value = false
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    renderFleet.value = res.data
    return true
  }

  return {
    videos,
    nextCursor,
    selectedVideo,
    filters,
    costs,
    renderFleet,
    hasActiveVideos,
    loading,
    loadingDetail,
    loadingCosts,
    loadingFleet,
    error,
    reset,
    fetchVideos,
    fetchVideo,
    refreshVideo,
    rerenderVideo,
    approveVideo,
    requestChanges,
    rejectVideo,
    retryVideo,
    markPublished,
    archiveVideo,
    fetchCosts,
    fetchRenderFleet,
  }
})
