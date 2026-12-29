import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { insightsProvider } from '@insights/providers/insights.provider'
import type {
  IChannelMetric,
  IInsightsSummary,
  IVideoMetric,
  IYoutubeLinkSummary,
} from '@insights/types/IInsights.types'

export const InsightsStore = defineStore('insights', () => {
  const summary = ref<IInsightsSummary | null>(null)
  const channelMetrics = ref<IChannelMetric[]>([])
  const videoMetrics = ref<IVideoMetric[]>([])
  const youtubeLinks = ref<IYoutubeLinkSummary[]>([])
  const youtubeLinksLoaded = ref(false)
  const loading = ref(false)
  const loadingChannelMetrics = ref(false)
  const error = ref<string | null>(null)

  const totalViews = computed(() => {
    if (!summary.value) return 0
    return Object.values(summary.value.channels).reduce((sum, c) => sum + c.views, 0)
  })

  const totalRevenueUsd = computed(() => {
    if (!summary.value) return 0
    return Object.values(summary.value.channels).reduce((sum, c) => sum + c.estimatedRevenueUsd, 0)
  })

  const linkedChannelIds = computed(() => new Set(youtubeLinks.value.map((l) => l.channelId)))
  const linkedCount = computed(() => linkedChannelIds.value.size)
  const isChannelLinked = (channelId: string) => linkedChannelIds.value.has(channelId)

  const fetchSummary = async (days = 28, channelIds?: string[]) => {
    loading.value = true
    error.value = null
    const res = await insightsProvider.getSummary(days, channelIds)
    loading.value = false
    if (!res.success || !res.data) {
      error.value = res.message
      return false
    }
    summary.value = res.data
    return true
  }

  const fetchChannelMetrics = async (channelId: string, from?: string, to?: string) => {
    loadingChannelMetrics.value = true
    error.value = null
    const res = await insightsProvider.getChannelMetrics(channelId, from, to)
    loadingChannelMetrics.value = false
    if (!res.success || !res.data) {
      error.value = res.message
      return false
    }
    channelMetrics.value = res.data
    return true
  }

  const fetchVideoMetrics = async (videoId: string, from?: string, to?: string) => {
    loading.value = true
    error.value = null
    const res = await insightsProvider.getVideoMetrics(videoId, from, to)
    loading.value = false
    if (!res.success || !res.data) {
      error.value = res.message
      return false
    }
    videoMetrics.value = res.data
    return true
  }

  const fetchYoutubeLinks = async () => {
    error.value = null
    const res = await insightsProvider.listYoutubeLinks()
    if (!res.success || !res.data) {
      error.value = res.message
      return false
    }
    youtubeLinks.value = res.data.items
    youtubeLinksLoaded.value = true
    return true
  }

  const linkYoutube = async (channelId: string) => {
    error.value = null
    const res = await insightsProvider.linkYoutube(channelId)
    if (!res.success || !res.data) {
      error.value = res.message
      return null
    }
    return res.data
  }

  const unlinkYoutube = async (channelId: string) => {
    error.value = null
    const res = await insightsProvider.unlinkYoutube(channelId)
    if (!res.success) {
      error.value = res.message
      return false
    }
    return true
  }

  const syncYoutube = async (channelId: string) => {
    error.value = null
    const res = await insightsProvider.syncYoutube(channelId)
    if (!res.success) {
      error.value = res.message
      return false
    }
    return true
  }

  return {
    summary,
    channelMetrics,
    videoMetrics,
    youtubeLinks,
    youtubeLinksLoaded,
    linkedChannelIds,
    linkedCount,
    isChannelLinked,
    totalViews,
    totalRevenueUsd,
    loading,
    loadingChannelMetrics,
    error,
    fetchSummary,
    fetchChannelMetrics,
    fetchVideoMetrics,
    fetchYoutubeLinks,
    linkYoutube,
    unlinkYoutube,
    syncYoutube,
  }
})
