// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient } from "@aws-sdk/client-eventbridge";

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

// Shared AWS clients reused across warm invocations
const deps: InsightsDeps = {
  doc: DynamoDBDocumentClient.from(new DynamoDBClient({})),
  events: new EventBridgeClient({}),
  youtubeLinkTable: process.env.YOUTUBE_LINK_TABLE_NAME ?? "",
  oauthStateTable: process.env.OAUTH_STATE_TABLE_NAME ?? "",
  channelMetricTable: process.env.CHANNEL_METRIC_TABLE_NAME ?? "",
  videoMetricTable: process.env.VIDEO_METRIC_TABLE_NAME ?? "",
  busName: process.env.EVENT_BUS_NAME ?? "",
  apiBaseUrl: process.env.INSIGHTS_API_URL ?? "",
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
