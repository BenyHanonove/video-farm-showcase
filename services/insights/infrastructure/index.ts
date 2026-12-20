// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared config loader and env keys
import { EnvKey, loadConfig, type JsonValue } from "@vf/shared";

// Runtime layer handler wrapper and CQRS client types
import { createLayerHandler, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Infrastructure CQRS read/write operations
import {
  getChannel,
  listAllMetrics,
  listChannelMetrics,
  listVideoMetrics,
  type DateRange,
  type InsightsReadDeps,
} from "@vf/insights/infrastructure/insights/read.repository";
import {
  consumeOAuthState,
  createOAuthState,
  publishInsightsEvent,
  syncChannelMetrics,
  unlinkYoutube,
  type InsightsWriteDeps,
} from "@vf/insights/infrastructure/insights/write.repository";

// Validate required runtime environment at cold start
const insightsConfig = loadConfig(process.env, {
  YOUTUBE_LINK_TABLE_NAME: { required: true },
  OAUTH_STATE_TABLE_NAME: { required: true },
  CHANNEL_METRIC_TABLE_NAME: { required: true },
  VIDEO_METRIC_TABLE_NAME: { required: true },
  EVENT_BUS_NAME: { required: true },
});

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const events = new EventBridgeClient({});

const readDeps: InsightsReadDeps = {
  doc: readClient,
  oauthStateTable: insightsConfig.OAUTH_STATE_TABLE_NAME,
  channelMetricTable: insightsConfig.CHANNEL_METRIC_TABLE_NAME,
  videoMetricTable: insightsConfig.VIDEO_METRIC_TABLE_NAME,
  channelTable: process.env[EnvKey.ChannelTableName],
};

const writeDeps: InsightsWriteDeps = {
  readDoc: readClient,
  writeDoc: writeClient,
  events,
  youtubeLinkTable: insightsConfig.YOUTUBE_LINK_TABLE_NAME,
  oauthStateTable: insightsConfig.OAUTH_STATE_TABLE_NAME,
  channelMetricTable: insightsConfig.CHANNEL_METRIC_TABLE_NAME,
  videoMetricTable: insightsConfig.VIDEO_METRIC_TABLE_NAME,
  busName: insightsConfig.EVENT_BUS_NAME,
  apiBaseUrl: process.env[EnvKey.InsightsApiUrl],
  fixtureMode: process.env[EnvKey.YoutubeFixture] === "1",
};

// Composition root for vf-[dev-]insights-infrastructure
export const handler = createLayerHandler({
  "channel.get": (payload, ctx) =>
    getChannel(readDeps, (payload as { channelId: string }).channelId, ctx.ownerId),
  "oauth.createState": (payload) => createOAuthState(writeDeps, (payload as { channelId: string }).channelId),
  "oauth.consumeState": (payload) => consumeOAuthState(writeDeps, (payload as { state: string }).state),
  "youtube.unlink": (payload) => unlinkYoutube(writeDeps, (payload as { channelId: string }).channelId),
  "youtube.syncChannel": (payload) => syncChannelMetrics(writeDeps, (payload as { channelId: string }).channelId),
  "metrics.listChannel": (payload) => {
    const p = payload as { channelId: string } & DateRange;
    return listChannelMetrics(readDeps, p.channelId, { from: p.from, to: p.to });
  },
  "metrics.listVideo": (payload) => {
    const p = payload as { videoId: string } & DateRange;
    return listVideoMetrics(readDeps, p.videoId, { from: p.from, to: p.to });
  },
  "metrics.listAll": (payload) =>
    listAllMetrics(readDeps, (payload ?? {}) as { channelIds?: string[]; from?: string; to?: string }),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: JsonValue | object };
    return publishInsightsEvent(writeDeps.events, writeDeps.busName, p.detailType, p.detail);
  },
});
