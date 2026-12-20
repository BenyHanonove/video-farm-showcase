// Domain metric DTO types
import type { ChannelMetricDto, InsightsSummaryDto, VideoMetricDto } from "@vf/insights/domain/insights.contract";

// Daily channel metric row stored in ChannelMetricDaily
export interface ChannelMetricRow {
  channelId: string;
  date: string;
  views: number;
  estimatedMinutesWatched: number;
  subscribersGained: number;
  subscribersLost: number;
  impressions: number;
  impressionsCtr: number;
  estimatedRevenueUsd: number | null;
}

// Daily video metric row stored in VideoMetricDaily
export interface VideoMetricRow {
  channelVideo: string;
  channelId?: string;
  videoId?: string;
  date: string;
  views: number;
  averageViewDurationSec: number;
  averageViewPercentage: number;
  likes: number;
  comments: number;
  impressions: number;
  impressionsCtr: number;
  estimatedRevenueUsd: number | null;
}

// Project a stored ChannelMetricRow to its strict outbound DTO
export function toChannelMetricDto(row: ChannelMetricRow): ChannelMetricDto {
  return {
    channelId: row.channelId,
    date: row.date,
    views: row.views,
    estimatedMinutesWatched: row.estimatedMinutesWatched,
    subscribersGained: row.subscribersGained,
    subscribersLost: row.subscribersLost,
    impressions: row.impressions,
    impressionsCtr: row.impressionsCtr,
    estimatedRevenueUsd: row.estimatedRevenueUsd,
  };
}

// Project a stored VideoMetricRow to its strict outbound DTO (strips channelVideo storage key)
export function toVideoMetricDto(row: VideoMetricRow): VideoMetricDto {
  const [derivedChannelId = "", derivedVideoId = ""] = row.channelVideo.split("#");
  return {
    channelId: row.channelId ?? derivedChannelId,
    videoId: row.videoId ?? derivedVideoId,
    date: row.date,
    views: row.views,
    averageViewDurationSec: row.averageViewDurationSec,
    averageViewPercentage: row.averageViewPercentage,
    likes: row.likes,
    comments: row.comments,
    impressions: row.impressions,
    impressionsCtr: row.impressionsCtr,
    estimatedRevenueUsd: row.estimatedRevenueUsd,
  };
}

// Required read-only YouTube OAuth scopes
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/yt-analytics-monetary.readonly",
];

// Build Google OAuth consent URL with offline access, forced consent prompt, and S256 PKCE challenge
export function buildYoutubeConsentUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

// Compute per-channel totals and per-video leaderboard from daily rows
export function summarizeInsights(input: {
  channelRows: ChannelMetricRow[];
  videoRows: VideoMetricRow[];
}): InsightsSummaryDto {
  const channels: Record<
    string,
    { views: number; estimatedMinutesWatched: number; netSubscribers: number; estimatedRevenueUsd: number }
  > = {};

  for (const row of input.channelRows) {
    const cur = channels[row.channelId] ?? {
      views: 0,
      estimatedMinutesWatched: 0,
      netSubscribers: 0,
      estimatedRevenueUsd: 0,
    };
    cur.views += row.views;
    cur.estimatedMinutesWatched += row.estimatedMinutesWatched;
    cur.netSubscribers += row.subscribersGained - row.subscribersLost;
    cur.estimatedRevenueUsd = Number((cur.estimatedRevenueUsd + (row.estimatedRevenueUsd ?? 0)).toFixed(2));
    channels[row.channelId] = cur;
  }

  const videoTotals = new Map<string, { channelId: string; videoId: string; views: number; avgPctSum: number; ctrSum: number; count: number }>();
  for (const row of input.videoRows) {
    const [channelId = "", videoId = ""] = row.channelVideo.split("#");
    const cur = videoTotals.get(row.channelVideo) ?? { channelId, videoId, views: 0, avgPctSum: 0, ctrSum: 0, count: 0 };
    cur.views += row.views;
    cur.avgPctSum += row.averageViewPercentage;
    cur.ctrSum += row.impressionsCtr;
    cur.count += 1;
    videoTotals.set(row.channelVideo, cur);
  }

  const leaderboard = Array.from(videoTotals.values())
    .map((v) => ({
      channelId: v.channelId,
      videoId: v.videoId,
      views: v.views,
      avgViewPercentage: Number((v.avgPctSum / v.count).toFixed(2)),
      impressionsCtr: Number((v.ctrSum / v.count).toFixed(4)),
    }))
    .sort((a, b) => b.views - a.views);

  return { channels, leaderboard };
}
