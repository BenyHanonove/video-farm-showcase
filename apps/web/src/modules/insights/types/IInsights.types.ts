export interface IChannelSummaryTotals {
  views: number
  estimatedMinutesWatched: number
  netSubscribers: number
  estimatedRevenueUsd: number
}

export interface IVideoLeaderboardEntry {
  channelId: string
  videoId: string
  views: number
  avgViewPercentage: number
  impressionsCtr: number
}

export interface IInsightsSummary {
  channels: Record<string, IChannelSummaryTotals>
  leaderboard: IVideoLeaderboardEntry[]
}

export interface IChannelMetric {
  channelId: string
  date: string
  views: number
  estimatedMinutesWatched: number
  subscribersGained: number
  subscribersLost: number
  impressions: number
  impressionsCtr: number
  estimatedRevenueUsd: number | null
}

export interface IVideoMetric {
  channelId: string
  videoId: string
  date: string
  views: number
  averageViewDurationSec: number
  averageViewPercentage: number
  likes: number
  comments: number
  impressions: number
  impressionsCtr: number
  estimatedRevenueUsd: number | null
}

export interface IYoutubeLinkSummary {
  channelId: string
  linkedAt: number
}

export interface IYoutubeLinksResponse {
  items: IYoutubeLinkSummary[]
}

export interface IYoutubeLinkResponse {
  authorizeUrl?: string
  status?: string
}
