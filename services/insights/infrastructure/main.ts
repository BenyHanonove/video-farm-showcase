// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared config loader
import { loadConfig } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Infrastructure operations
import {
  consumeOAuthState,
  createOAuthState,
  listAllMetrics,
  listChannelMetrics,
  listVideoMetrics,
  publishInsightsEvent,
  syncChannelMetrics,
  unlinkYoutube,
  type InsightsDeps,
} from "@vf/insights/infrastructure/insights-repo";

// Validate required runtime environment at cold start
const insightsConfig = loadConfig(process.env, {
  YOUTUBE_LINK_TABLE_NAME: { required: true },
  OAUTH_STATE_TABLE_NAME: { required: true },
  CHANNEL_METRIC_TABLE_NAME: { required: true },
  VIDEO_METRIC_TABLE_NAME: { required: true },
  EVENT_BUS_NAME: { required: true },
  INSIGHTS_API_URL: { required: true },
});

// Shared AWS clients reused across warm invocations
const deps: InsightsDeps = {
  doc: DynamoDBDocumentClient.from(new DynamoDBClient({})),
  events: new EventBridgeClient({}),
  youtubeLinkTable: insightsConfig.YOUTUBE_LINK_TABLE_NAME,
  oauthStateTable: insightsConfig.OAUTH_STATE_TABLE_NAME,
  channelMetricTable: insightsConfig.CHANNEL_METRIC_TABLE_NAME,
  videoMetricTable: insightsConfig.VIDEO_METRIC_TABLE_NAME,
  busName: insightsConfig.EVENT_BUS_NAME,
  apiBaseUrl: insightsConfig.INSIGHTS_API_URL,
  fixtureMode: process.env.YOUTUBE_FIXTURE === "1",
};

// Composition root for vf-[dev-]insights-infrastructure
export const handler = createLayerHandler({
  "oauth.createState": (payload) => createOAuthState(deps, (payload as { channelId: string }).channelId),
  "oauth.consumeState": (payload) => consumeOAuthState(deps, (payload as { state: string }).state),
  "youtube.unlink": (payload) => unlinkYoutube(deps, (payload as { channelId: string }).channelId),
  "youtube.syncChannel": (payload) => syncChannelMetrics(deps, (payload as { channelId: string }).channelId),
  "metrics.listChannel": (payload) => listChannelMetrics(deps, (payload as { channelId: string }).channelId),
  "metrics.listVideo": (payload) => listVideoMetrics(deps, (payload as { videoId: string }).videoId),
  "metrics.listAll": () => listAllMetrics(deps),
  "events.publish": (payload) => {
    const p = payload as { detailType: string; detail: unknown };
    return publishInsightsEvent(deps.events, deps.busName, p.detailType, p.detail);
  },
});
