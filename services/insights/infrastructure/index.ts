// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared config loader and env keys
import { EnvKey, loadConfig, type JsonValue } from "@vf/shared";

// Runtime layer handler wrapper, cached SSM reader, and CQRS client types
import {
  createCachedReader,
  createLayerHandler,
  type DynamoReadClient,
  type DynamoWriteClient,
  type SecureReader,
} from "@vf/runtime";

// Infrastructure CQRS read/write operations
import {
  getChannel,
  listAllMetrics,
  listChannelMetrics,
  listOwnerChannelIds,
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
  [EnvKey.YoutubeLinkTableName]: { required: true },
  [EnvKey.OAuthStateTableName]: { required: true },
  [EnvKey.ChannelMetricTableName]: { required: true },
  [EnvKey.VideoMetricTableName]: { required: true },
  EVENT_BUS_NAME: { required: true },
});

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const events = new EventBridgeClient({});
const ssm = new SSMClient({});

// Cached plain-string SSM reader for non-secret runtime configuration
const readSsmString: SecureReader = createCachedReader(async (name: string) => {
  try {
    const res = await ssm.send(new GetParameterCommand({ Name: name }));
    return res.Parameter?.Value;
  } catch (error) {
    if (error instanceof Error && error.name === "ParameterNotFound") {
      return undefined;
    }
    throw error;
  }
});

const readDeps: InsightsReadDeps = {
  doc: readClient,
  oauthStateTable: insightsConfig[EnvKey.OAuthStateTableName],
  channelMetricTable: insightsConfig[EnvKey.ChannelMetricTableName],
  videoMetricTable: insightsConfig[EnvKey.VideoMetricTableName],
  channelTable: process.env[EnvKey.ChannelTableName],
};

const writeDeps: InsightsWriteDeps = {
  readDoc: readClient,
  writeDoc: writeClient,
  events,
  youtubeLinkTable: insightsConfig[EnvKey.YoutubeLinkTableName],
  oauthStateTable: insightsConfig[EnvKey.OAuthStateTableName],
  channelMetricTable: insightsConfig[EnvKey.ChannelMetricTableName],
  videoMetricTable: insightsConfig[EnvKey.VideoMetricTableName],
  busName: insightsConfig.EVENT_BUS_NAME,
  fixtureMode: process.env[EnvKey.YoutubeFixture] === "1",
  readParam: readSsmString,
};

// Composition root for vf-[dev-]insights-infrastructure
export const handler = createLayerHandler({
  "channel.get": (payload, ctx) =>
    getChannel(readDeps, (payload as { channelId: string }).channelId, ctx.ownerId),
  "channel.listIds": (payload, ctx) =>
    listOwnerChannelIds(readDeps, ctx.ownerId, (payload as { limit?: number } | undefined)?.limit),
  "oauth.createState": (payload, ctx) =>
    createOAuthState(writeDeps, payload as { channelId: string; redirectUri: string }, ctx),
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
