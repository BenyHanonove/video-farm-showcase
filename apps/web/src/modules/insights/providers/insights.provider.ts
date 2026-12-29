import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import insightsRepository from '@insights/repository/insights.repository'
import type {
  IChannelMetric,
  IInsightsSummary,
  IVideoMetric,
  IYoutubeLinkResponse,
  IYoutubeLinksResponse,
} from '@insights/types/IInsights.types'

class InsightsProvider extends BaseProvider {
  getSummary(days = 28, channelIds?: string[]): Promise<IProviderResult<IInsightsSummary>> {
    return this.safeCall(insightsRepository.getSummary(days, channelIds), StatusCodes.OK)
  }

  getChannelMetrics(channelId: string, from?: string, to?: string): Promise<IProviderResult<IChannelMetric[]>> {
    return this.safeCall(insightsRepository.getChannelMetrics(channelId, from, to), StatusCodes.OK)
  }

  getVideoMetrics(videoId: string, from?: string, to?: string): Promise<IProviderResult<IVideoMetric[]>> {
    return this.safeCall(insightsRepository.getVideoMetrics(videoId, from, to), StatusCodes.OK)
  }

  listYoutubeLinks(): Promise<IProviderResult<IYoutubeLinksResponse>> {
    return this.safeCall(insightsRepository.listYoutubeLinks(), StatusCodes.OK)
  }

  linkYoutube(channelId: string): Promise<IProviderResult<IYoutubeLinkResponse>> {
    return this.safeCall(insightsRepository.linkYoutube(channelId), [StatusCodes.OK, StatusCodes.CREATED])
  }

  unlinkYoutube(channelId: string): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(insightsRepository.unlinkYoutube(channelId), StatusCodes.OK)
  }

  syncYoutube(channelId: string): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(insightsRepository.syncYoutube(channelId), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }
}

export const insightsProvider = new InsightsProvider()
