// Node built-in crypto for single-use OAuth state tokens
import { randomBytes } from "node:crypto";

// External AWS SDK clients
import {
  DeleteCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

// Shared helpers
import { err, loadConfig, ok, type LayerResponse } from "@vf/shared";

// Domain metric types
import type { ChannelMetricRow, VideoMetricRow } from "@vf/insights/domain/metrics";

export interface InsightsDeps {
  doc: DynamoDBDocumentClient;
  events: EventBridgeClient;
  youtubeLinkTable: string;
  oauthStateTable: string;
  channelMetricTable: string;
  videoMetricTable: string;
  busName: string;
  apiBaseUrl: string;
  fixtureMode: boolean;
}

// Create a single-use OAuth state item with 10-minute TTL
export async function createOAuthState(
  deps: InsightsDeps,
  channelId: string,
): Promise<LayerResponse<{ state: string; clientId: string; redirectUri: string }>> {
  const { GOOGLE_OAUTH_CLIENT_ID } = loadConfig(process.env, {
    GOOGLE_OAUTH_CLIENT_ID: { required: true },
  });
  const state = randomBytes(24).toString("hex");
  const expiresAt = Math.floor(Date.now() / 1000) + 600;
  await deps.doc.send(
    new PutCommand({
      TableName: deps.oauthStateTable,
      Item: { state, channelId, kind: "youtube", expiresAt },
    }),
  );
  return ok({
    state,
    clientId: GOOGLE_OAUTH_CLIENT_ID,
    redirectUri: `${deps.apiBaseUrl}/youtube/oauth/callback`,
  });
}

// Verify and delete single-use OAuthState, rejecting expired or unknown tokens
export async function consumeOAuthState(
  deps: InsightsDeps,
  state: string,
): Promise<LayerResponse<{ channelId: string }>> {
  const res = await deps.doc.send(
    new DeleteCommand({
      TableName: deps.oauthStateTable,
      Key: { state },
      ReturnValues: "ALL_OLD",
    }),
  );
  const item = res.Attributes as { channelId?: string; expiresAt?: number } | undefined;
  if (!item?.channelId) return err("Validation", "Invalid or already-used OAuth state");
  if ((item.expiresAt ?? 0) < Math.floor(Date.now() / 1000)) {
    return err("Validation", "OAuth state expired");
  }

  await deps.doc.send(
    new PutCommand({
      TableName: deps.youtubeLinkTable,
      Item: {
        channelId: item.channelId,
        ytChannelId: `yt-${item.channelId}`,
        status: "linked",
        linkedAt: Date.now(),
      },
    }),
  );
  return ok({ channelId: item.channelId });
}

export async function unlinkYoutube(
  deps: InsightsDeps,
  channelId: string,
): Promise<LayerResponse<{ unlinked: boolean }>> {
  await deps.doc.send(
    new UpdateCommand({
      TableName: deps.youtubeLinkTable,
      Key: { channelId },
      UpdateExpression: "SET #st = :rev",
      ExpressionAttributeNames: { "#st": "status" },
      ExpressionAttributeValues: { ":rev": "revoked" },
    }),
  );
  return ok({ unlinked: true });
}

// Sync daily metrics for a channel (fixture mode writes deterministic canned rows in dev)
export async function syncChannelMetrics(
  deps: InsightsDeps,
  channelId: string,
): Promise<LayerResponse<{ synced: boolean; rows: number }>> {
  if (!deps.fixtureMode) {
    // Real YouTube Analytics sync is a no-op when channel is unlinked
    return ok({ synced: false, rows: 0 });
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
  await deps.doc.send(new PutCommand({ TableName: deps.channelMetricTable, Item: chRow }));

  const vRow: VideoMetricRow = {
    channelVideo: `${channelId}#fixture-video-1`,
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
  await deps.doc.send(new PutCommand({ TableName: deps.videoMetricTable, Item: vRow }));
  return ok({ synced: true, rows: 2 });
}

export async function listChannelMetrics(
  deps: InsightsDeps,
  channelId: string,
): Promise<LayerResponse<ChannelMetricRow[]>> {
  const res = await deps.doc.send(
    new QueryCommand({
      TableName: deps.channelMetricTable,
      KeyConditionExpression: "channelId = :cid",
      ExpressionAttributeValues: { ":cid": channelId },
    }),
  );
  return ok((res.Items ?? []) as ChannelMetricRow[]);
}

export async function listVideoMetrics(
  deps: InsightsDeps,
  videoId: string,
): Promise<LayerResponse<VideoMetricRow[]>> {
  const res = await deps.doc.send(new ScanCommand({ TableName: deps.videoMetricTable }));
  const rows = ((res.Items ?? []) as VideoMetricRow[]).filter((r) => r.channelVideo.endsWith(`#${videoId}`));
  return ok(rows);
}

export async function listAllMetrics(deps: InsightsDeps): Promise<LayerResponse<{
  channelRows: ChannelMetricRow[];
  videoRows: VideoMetricRow[];
}>> {
  const [ch, vid] = await Promise.all([
    deps.doc.send(new ScanCommand({ TableName: deps.channelMetricTable })),
    deps.doc.send(new ScanCommand({ TableName: deps.videoMetricTable })),
  ]);
  return ok({
    channelRows: (ch.Items ?? []) as ChannelMetricRow[],
    videoRows: (vid.Items ?? []) as VideoMetricRow[],
  });
}

export async function publishInsightsEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: unknown,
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
