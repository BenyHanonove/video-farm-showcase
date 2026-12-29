import { apiClient } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type {
  IChannelMetric,
  IInsightsSummary,
  IVideoMetric,
  IYoutubeLinkResponse,
  IYoutubeLinksResponse,
} from '@insights/types/IInsights.types'

class InsightsRepository extends BaseRepository {
  constructor() {
    super(apiClient)
  }

  getSummary(days = 28, channelIds?: string[]): Promise<IApiResponse<IInsightsSummary>> {
    return this.get<IInsightsSummary>(
      '/insights/summary',
      { channels: {}, leaderboard: [] },
      {
        days,
        channelIds: channelIds?.length ? channelIds.join(',') : undefined,
      },
    )
  }

  getChannelMetrics(channelId: string, from?: string, to?: string): Promise<IApiResponse<IChannelMetric[]>> {
    return this.get<IChannelMetric[]>(`/channels/${channelId}/metrics`, [], { from, to })
  }

  getVideoMetrics(videoId: string, from?: string, to?: string): Promise<IApiResponse<IVideoMetric[]>> {
    return this.get<IVideoMetric[]>(`/videos/${videoId}/metrics`, [], { from, to })
  }

  listYoutubeLinks(): Promise<IApiResponse<IYoutubeLinksResponse>> {
    return this.get<IYoutubeLinksResponse>('/youtube/links', { items: [] })
  }

  linkYoutube(channelId: string): Promise<IApiResponse<IYoutubeLinkResponse>> {
    return this.post<IYoutubeLinkResponse>(`/channels/${channelId}/youtube/link`, {}, {})
  }

  unlinkYoutube(channelId: string): Promise<IApiResponse<Record<string, unknown>>> {
    return this.del<Record<string, unknown>>(`/channels/${channelId}/youtube/link`, {})
  }

  syncYoutube(channelId: string): Promise<IApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>>(`/channels/${channelId}/youtube/sync`, {}, {})
  }
}

export const insightsRepository = new InsightsRepository()
export default insightsRepository
