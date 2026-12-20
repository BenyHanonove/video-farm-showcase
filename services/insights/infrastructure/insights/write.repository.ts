// Node built-in crypto for single-use OAuth state tokens
import { randomBytes } from "node:crypto";

// External AWS EventBridge client
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

// Shared helpers
import { err, loadConfig, ok, type JsonValue, type LayerResponse } from "@vf/shared";

// Runtime strict CQRS write model and client interfaces
import {
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime";

// Domain table schemas and metric row types
import {
  ChannelMetricDailyTableSchema,
  OAuthStateTableSchema,
  VideoMetricDailyTableSchema,
  YoutubeLinkTableSchema,
} from "@vf/insights/domain/insights.contract";
import type { ChannelMetricRow, VideoMetricRow } from "@vf/insights/domain/metrics.domain";

// Read-repo helper for loading OAuth state prior to conditional consumption
import { getOAuthState } from "@vf/insights/infrastructure/insights/read.repository";

// Write-side dependencies for insights mutations and event publishing
export interface InsightsWriteDeps {
  readDoc: DynamoReadClient;
  writeDoc: DynamoWriteClient;
  events: EventBridgeClient;
  youtubeLinkTable: string;
  oauthStateTable: string;
  channelMetricTable: string;
  videoMetricTable: string;
  busName: string;
  apiBaseUrl?: string;
  fixtureMode: boolean;
}

// Create a single-use OAuth state item with 10-minute TTL
export async function createOAuthState(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "oauthStateTable" | "apiBaseUrl">,
  channelId: string,
): Promise<LayerResponse<{ state: string; clientId: string; redirectUri: string }>> {
  const { GOOGLE_OAUTH_CLIENT_ID, INSIGHTS_API_URL } = loadConfig(
    {
      ...process.env,
      ...(deps.apiBaseUrl !== undefined ? { INSIGHTS_API_URL: deps.apiBaseUrl } : {}),
    },
    {
      GOOGLE_OAUTH_CLIENT_ID: { required: true },
      INSIGHTS_API_URL: { required: true },
    },
  );
  const state = randomBytes(24).toString("hex");
  const expiresAt = Math.floor(Date.now() / 1000) + 600;
  const model = new DynamoWriteModel(deps.writeDoc, deps.oauthStateTable, OAuthStateTableSchema);
  const putRes = await model.put({ state, channelId, kind: "youtube", expiresAt });
  if (!putRes.ok) return putRes;

  return ok({
    state,
    clientId: GOOGLE_OAUTH_CLIENT_ID,
    redirectUri: `${INSIGHTS_API_URL}/youtube/oauth/callback`,
  });
}

// Validate state, perform work, then delete state so a failed callback does not burn it
export async function consumeOAuthState(
  deps: Pick<InsightsWriteDeps, "readDoc" | "writeDoc" | "oauthStateTable" | "youtubeLinkTable" | "fixtureMode">,
  state: string,
): Promise<LayerResponse<{ channelId: string; source: "fixture" }>> {
  const existing = await getOAuthState(
    { doc: deps.readDoc, oauthStateTable: deps.oauthStateTable },
    state,
  );
  if (!existing.ok) return existing;
  const item = existing.data;
  if (!item?.channelId) return err("Validation", "Invalid or already-used OAuth state");
  if (item.expiresAt < Math.floor(Date.now() / 1000)) {
    return err("Validation", "OAuth state expired");
  }

  if (!deps.fixtureMode) {
    return err("NotImplemented", "YouTube OAuth token exchange is not implemented", {
      code: "NOT_IMPLEMENTED",
    });
  }

  const linkModel = new DynamoWriteModel(deps.writeDoc, deps.youtubeLinkTable, YoutubeLinkTableSchema);
  const putRes = await linkModel.put({
    channelId: item.channelId,
    ytChannelId: `yt-${item.channelId}`,
    status: "linked",
    source: "fixture",
    linkedAt: Date.now(),
  });
  if (!putRes.ok) return putRes;

  const stateModel = new DynamoWriteModel(deps.writeDoc, deps.oauthStateTable, OAuthStateTableSchema);
  const delRes = await stateModel.delete({ state });
  if (!delRes.ok) return delRes;

  return ok({ channelId: item.channelId, source: "fixture" });
}

// Mark a YouTube channel link as revoked
export async function unlinkYoutube(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "youtubeLinkTable">,
  channelId: string,
): Promise<LayerResponse<{ unlinked: boolean }>> {
  const model = new DynamoWriteModel(deps.writeDoc, deps.youtubeLinkTable, YoutubeLinkTableSchema);
  const res = await model.update(
    { channelId },
    {
      UpdateExpression: "SET #st = :rev",
      ExpressionAttributeNames: { "#st": "status" },
      ExpressionAttributeValues: { ":rev": "revoked" },
    },
  );
  if (!res.ok) return res;
  return ok({ unlinked: true });
}

// Sync daily metrics for a channel (fixture mode writes deterministic canned rows in dev)
export async function syncChannelMetrics(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "channelMetricTable" | "videoMetricTable" | "fixtureMode">,
  channelId: string,
): Promise<LayerResponse<{ synced: boolean; rows: number }>> {
  if (!deps.fixtureMode) {
    return err("NotImplemented", "YouTube Analytics sync is not implemented", {
      code: "NOT_IMPLEMENTED",
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const chRow: ChannelMetricRow = {
    channelId,
    date: today,
    views: 420,
    estimatedMinutesWatched: 1680,
    subscribersGained: 14,
    subscribersLost: 2,
    impressions: 5200,
    impressionsCtr: 0.062,
    estimatedRevenueUsd: 6.4,
  };
  const chModel = new DynamoWriteModel(deps.writeDoc, deps.channelMetricTable, ChannelMetricDailyTableSchema);
  const chRes = await chModel.put(chRow);
  if (!chRes.ok) return chRes;

  const vRow: VideoMetricRow & { channelId: string; videoId: string } = {
    channelVideo: `${channelId}#fixture-video-1`,
    channelId,
    videoId: "fixture-video-1",
    date: today,
    views: 420,
    averageViewDurationSec: 240,
    averageViewPercentage: 58.4,
    likes: 31,
    comments: 7,
    impressions: 5200,
    impressionsCtr: 0.062,
    estimatedRevenueUsd: 6.4,
  };
  const vidModel = new DynamoWriteModel(deps.writeDoc, deps.videoMetricTable, VideoMetricDailyTableSchema);
  const vidRes = await vidModel.put(vRow);
  if (!vidRes.ok) return vidRes;

  return ok({ synced: true, rows: 2 });
}

// Publish an insights domain event to EventBridge
export async function publishInsightsEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: JsonValue | object,
): Promise<LayerResponse<{ published: boolean }>> {
  await events.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: busName,
          Source: "vf.insights",
          DetailType: detailType,
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );
  return ok({ published: true });
}
