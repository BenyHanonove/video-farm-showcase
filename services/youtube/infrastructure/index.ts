// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import { LambdaClient } from "@aws-sdk/client-lambda";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared config loader, env keys, and stage resolver
import { EnvKey, loadConfig, requireStage, type JsonValue, type Stage } from "@vf/shared";

// Runtime layer handler wrapper, cached SSM reader, and CQRS client types
import {
  createCachedReader,
  createLayerHandler,
  type DynamoReadClient,
  type DynamoWriteClient,
  type LambdaSendClient,
  type SecureReader,
} from "@vf/runtime";

// Infrastructure cross-service channel lookup and CQRS read/write operations
import { getOwnedChannel } from "@vf/youtube/infrastructure/channel/channel.ops";
import {
  listAllMetrics,
  listChannelMetrics,
  listOwnerYoutubeLinks,
  listVideoMetrics,
  type DateRange,
  type InsightsReadDeps,
} from "@vf/youtube/infrastructure/insights/read.repository";
import {
  consumeOAuthState,
  createOAuthState,
  publishInsightsEvent,
  syncChannelMetrics,
  unlinkYoutube,
  type InsightsWriteDeps,
} from "@vf/youtube/infrastructure/insights/write.repository";

// Validate required runtime environment at cold start (no upstream table names)
const youtubeConfig = loadConfig(process.env, {
  [EnvKey.YoutubeLinkTableName]: { required: true },
  [EnvKey.OAuthStateTableName]: { required: true },
  [EnvKey.ChannelMetricTableName]: { required: true },
  [EnvKey.VideoMetricTableName]: { required: true },
  EVENT_BUS_NAME: { required: true },
});
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const events = new EventBridgeClient({});
const lambda = new LambdaClient({}) as object as LambdaSendClient;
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
  youtubeLinkTable: youtubeConfig[EnvKey.YoutubeLinkTableName],
  oauthStateTable: youtubeConfig[EnvKey.OAuthStateTableName],
  channelMetricTable: youtubeConfig[EnvKey.ChannelMetricTableName],
  videoMetricTable: youtubeConfig[EnvKey.VideoMetricTableName],
};

const writeDeps: InsightsWriteDeps = {
  readDoc: readClient,
  writeDoc: writeClient,
  events,
  youtubeLinkTable: youtubeConfig[EnvKey.YoutubeLinkTableName],
  oauthStateTable: youtubeConfig[EnvKey.OAuthStateTableName],
  channelMetricTable: youtubeConfig[EnvKey.ChannelMetricTableName],
  videoMetricTable: youtubeConfig[EnvKey.VideoMetricTableName],
  busName: youtubeConfig.EVENT_BUS_NAME,
  fixtureMode: process.env[EnvKey.YoutubeFixture] === "1",
  readParam: readSsmString,
};

// Composition root for vf-[dev-]youtube-infrastructure
export const handler = createLayerHandler({
  "channel.get": (payload, ctx) =>
    getOwnedChannel(lambda, stage, (payload as { id: string }).id, ctx),
  "youtube.listLinks": (_payload, ctx) =>
    listOwnerYoutubeLinks(readDeps, ctx.ownerId),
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
