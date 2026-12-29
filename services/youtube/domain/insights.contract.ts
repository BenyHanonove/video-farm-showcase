// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, TimestampSchema, UlidSchema } from "@vf/shared";

// Strict calendar date string schema requiring YYYY-MM-DD format
export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD date")
  .refine((value) => {
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    if (Number.isNaN(ms)) return false;
    return new Date(ms).toISOString().slice(0, 10) === value;
  }, "Invalid calendar date");

// Inbound request DTO for channel-scoped YouTube link/unlink/sync commands
export const LinkYoutubeRequestSchema = z
  .object({
    channelId: z.string().trim().min(1, "channelId is required"),
  })
  .strict();

// Inbound query DTO for channel and video metric range queries
export const MetricsQuerySchema = z
  .object({
    channelId: z.string().trim().min(1).optional(),
    from: IsoDateSchema.optional(),
    to: IsoDateSchema.optional(),
  })
  .strict()
  .refine(
    (data) => !(data.from && data.to && data.from > data.to),
    { message: "from must not be after to", path: ["from"] },
  );

// Inbound query DTO for insights summary endpoint
export const SummaryQuerySchema = z
  .object({
    days: z.number().int().min(1, "days must be between 1 and 365").max(365, "days must be between 1 and 365").default(28),
    channelIds: z.array(UlidSchema).max(50, "At most 50 channelIds allowed").optional(),
  })
  .strict();

// Outbound strict DTO for daily channel metrics
export const ChannelMetricDtoSchema = z
  .object({
    channelId: z.string().min(1),
    date: IsoDateSchema,
    views: z.number().finite().nonnegative(),
    estimatedMinutesWatched: z.number().finite().nonnegative(),
    subscribersGained: z.number().finite().nonnegative(),
    subscribersLost: z.number().finite().nonnegative(),
    impressions: z.number().finite().nonnegative(),
    impressionsCtr: z.number().finite().nonnegative(),
    estimatedRevenueUsd: z.number().finite().nonnegative().nullable(),
  })
  .strict();

// Outbound strict DTO for daily video metrics (excludes storage-only channelVideo key)
export const VideoMetricDtoSchema = z
  .object({
    channelId: z.string().min(1),
    videoId: z.string().min(1),
    date: IsoDateSchema,
    views: z.number().finite().nonnegative(),
    averageViewDurationSec: z.number().finite().nonnegative(),
    averageViewPercentage: z.number().finite().nonnegative(),
    likes: z.number().finite().nonnegative(),
    comments: z.number().finite().nonnegative(),
    impressions: z.number().finite().nonnegative(),
    impressionsCtr: z.number().finite().nonnegative(),
    estimatedRevenueUsd: z.number().finite().nonnegative().nullable(),
  })
  .strict();

// Outbound strict DTO for per-channel summary totals
export const ChannelSummaryTotalsSchema = z
  .object({
    views: z.number().finite().nonnegative(),
    estimatedMinutesWatched: z.number().finite().nonnegative(),
    netSubscribers: z.number().finite(),
    estimatedRevenueUsd: z.number().finite(),
  })
  .strict();

// Outbound strict DTO for per-video leaderboard entry
export const VideoLeaderboardEntrySchema = z
  .object({
    channelId: z.string().min(1),
    videoId: z.string().min(1),
    views: z.number().finite().nonnegative(),
    avgViewPercentage: z.number().finite().nonnegative(),
    impressionsCtr: z.number().finite().nonnegative(),
  })
  .strict();

// Outbound strict DTO for aggregated insights summary
export const InsightsSummaryDtoSchema = z
  .object({
    channels: z.record(z.string(), ChannelSummaryTotalsSchema),
    leaderboard: z.array(VideoLeaderboardEntrySchema),
  })
  .strict();

// Outbound strict DTO for a single linked YouTube channel summary
export const YoutubeLinkSummaryDtoSchema = z
  .object({
    channelId: z.string().min(1),
    linkedAt: TimestampSchema,
  })
  .strict();

// Outbound strict DTO for GET /youtube/links response
export const YoutubeLinksResponseSchema = z
  .object({
    items: z.array(YoutubeLinkSummaryDtoSchema),
  })
  .strict();

// DynamoDB record schema for YouTube channel link state
export const YoutubeLinkRecordSchema = z
  .object({
    channelId: z.string().min(1),
    owner: z.string().min(1).optional(),
    ytChannelId: z.string().min(1),
    status: z.enum(["linked", "revoked"]),
    source: z.enum(["fixture", "oauth"]).optional(),
    linkedAt: TimestampSchema,
  })
  .strict();

// Declarative DynamoDB table schema for YouTube links
export const YoutubeLinkTableSchema = defineDynamoTable({
  logicalName: "YoutubeLink",
  hashKey: "channelId",
  gsis: [{ name: "byOwner", hashKey: "owner" }],
  recordSchema: YoutubeLinkRecordSchema,
  buildKey: (key: { channelId: string }) => ({ channelId: key.channelId }),
});

// DynamoDB record schema for single-use OAuth state tokens with TTL
export const OAuthStateRecordSchema = z
  .object({
    state: z.string().min(1),
    ownerId: z.string().min(1),
    channelId: z.string().min(1),
    codeVerifier: z.string().min(1),
    kind: z.string().min(1).optional(),
    expiresAt: TimestampSchema,
  })
  .strict();

// Declarative DynamoDB table schema for OAuth state tokens
export const OAuthStateTableSchema = defineDynamoTable({
  logicalName: "OAuthState",
  hashKey: "state",
  ttlAttribute: "expiresAt",
  recordSchema: OAuthStateRecordSchema,
  buildKey: (key: { state: string }) => ({ state: key.state }),
});

// DynamoDB record schema for daily channel metrics
export const ChannelMetricDailyRecordSchema = ChannelMetricDtoSchema;

// Declarative DynamoDB table schema for daily channel metrics
export const ChannelMetricDailyTableSchema = defineDynamoTable({
  logicalName: "ChannelMetricDaily",
  hashKey: "channelId",
  rangeKey: "date",
  recordSchema: ChannelMetricDailyRecordSchema,
  buildKey: (key: { channelId: string; date: string }) => ({
    channelId: key.channelId,
    date: key.date,
  }),
});

// DynamoDB record schema for daily video metrics (includes storage key channelVideo)
export const VideoMetricDailyRecordSchema = z
  .object({
    channelVideo: z.string().min(1),
    channelId: z.string().min(1).optional(),
    videoId: z.string().min(1).optional(),
    date: IsoDateSchema,
    views: z.number().finite().nonnegative(),
    averageViewDurationSec: z.number().finite().nonnegative(),
    averageViewPercentage: z.number().finite().nonnegative(),
    likes: z.number().finite().nonnegative(),
    comments: z.number().finite().nonnegative(),
    impressions: z.number().finite().nonnegative(),
    impressionsCtr: z.number().finite().nonnegative(),
    estimatedRevenueUsd: z.number().finite().nonnegative().nullable(),
  })
  .strict();

// Declarative DynamoDB table schema for daily video metrics with both GSIs
export const VideoMetricDailyTableSchema = defineDynamoTable({
  logicalName: "VideoMetricDaily",
  hashKey: "channelVideo",
  rangeKey: "date",
  gsis: [
    { name: "byVideoDate", hashKey: "videoId", rangeKey: "date" },
    { name: "byChannelDate", hashKey: "channelId", rangeKey: "date" },
  ],
  recordSchema: VideoMetricDailyRecordSchema,
  buildKey: (key: { channelVideo: string; date: string }) => ({
    channelVideo: key.channelVideo,
    date: key.date,
  }),
});

export type LinkYoutubeRequest = z.infer<typeof LinkYoutubeRequestSchema>;
export type MetricsQuery = z.infer<typeof MetricsQuerySchema>;
export type SummaryQuery = z.infer<typeof SummaryQuerySchema>;
export type ChannelMetricDto = z.infer<typeof ChannelMetricDtoSchema>;
export type VideoMetricDto = z.infer<typeof VideoMetricDtoSchema>;
export type InsightsSummaryDto = z.infer<typeof InsightsSummaryDtoSchema>;
export type YoutubeLinkSummaryDto = z.infer<typeof YoutubeLinkSummaryDtoSchema>;
export type YoutubeLinksResponse = z.infer<typeof YoutubeLinksResponseSchema>;
export type YoutubeLinkRecord = z.infer<typeof YoutubeLinkRecordSchema>;
export type OAuthStateRecord = z.infer<typeof OAuthStateRecordSchema>;
export type ChannelMetricDailyRecord = z.infer<typeof ChannelMetricDailyRecordSchema>;
export type VideoMetricDailyRecord = z.infer<typeof VideoMetricDailyRecordSchema>;
