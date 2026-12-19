// Node built-in crypto for single-use OAuth state tokens
import { randomBytes } from "node:crypto";

// External AWS SDK clients
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
  type QueryCommandInput,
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
  channelTable?: string;
  busName: string;
  apiBaseUrl?: string;
  fixtureMode: boolean;
}

export interface DateRange {
  from?: string;
  to?: string;
}

// Paginated DynamoDB Query helper following LastEvaluatedKey until exhausted
export async function queryAll<T>(
  client: DynamoDBDocumentClient,
  params: QueryCommandInput,
): Promise<T[]> {
  const items: T[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const res = await client.send(
      new QueryCommand({
        ...params,
        ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
      }),
    );
    if (res.Items) {
      items.push(...(res.Items as T[]));
    }
    lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey);
  return items;
}

// Append optional date range condition to a DynamoDB Query KeyConditionExpression
function applyDateRange(
  baseExpression: string,
  baseValues: Record<string, unknown>,
  range?: DateRange,
): {
  KeyConditionExpression: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
} {
  if (range?.from && range?.to) {
    return {
      KeyConditionExpression: `${baseExpression} AND #d BETWEEN :from AND :to`,
      ExpressionAttributeNames: { "#d": "date" },
      ExpressionAttributeValues: { ...baseValues, ":from": range.from, ":to": range.to },
    };
  }
  if (range?.from) {
    return {
      KeyConditionExpression: `${baseExpression} AND #d >= :from`,
      ExpressionAttributeNames: { "#d": "date" },
      ExpressionAttributeValues: { ...baseValues, ":from": range.from },
    };
  }
  if (range?.to) {
    return {
      KeyConditionExpression: `${baseExpression} AND #d <= :to`,
      ExpressionAttributeNames: { "#d": "date" },
      ExpressionAttributeValues: { ...baseValues, ":to": range.to },
    };
  }
  return {
    KeyConditionExpression: baseExpression,
    ExpressionAttributeValues: baseValues,
  };
}

// Load a channel record to verify ownership using Channel table composite key (owner, id)
export async function getChannel(
  deps: InsightsDeps,
  channelId: string,
  ownerId: string,
): Promise<LayerResponse<{ channelId: string; ownerId: string } | null>> {
  if (!deps.channelTable) {
    return err("Upstream", "Channel table is not configured");
  }
  const res = await deps.doc.send(
    new GetCommand({
      TableName: deps.channelTable,
      Key: { owner: ownerId, id: channelId },
    }),
  );
  const item = res.Item as { id?: string; owner?: string } | undefined;
  if (!item?.owner) return ok(null);
  return ok({ channelId: item.id ?? channelId, ownerId: item.owner });
}

// Create a single-use OAuth state item with 10-minute TTL
export async function createOAuthState(
  deps: InsightsDeps,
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
  await deps.doc.send(
    new PutCommand({
      TableName: deps.oauthStateTable,
      Item: { state, channelId, kind: "youtube", expiresAt },
    }),
  );
  return ok({
    state,
    clientId: GOOGLE_OAUTH_CLIENT_ID,
    redirectUri: `${INSIGHTS_API_URL}/youtube/oauth/callback`,
  });
}

// Validate state, perform work, then delete state so a failed callback does not burn it
export async function consumeOAuthState(
  deps: InsightsDeps,
  state: string,
): Promise<LayerResponse<{ channelId: string; source: "fixture" }>> {
  const res = await deps.doc.send(
    new GetCommand({
      TableName: deps.oauthStateTable,
      Key: { state },
    }),
  );
  const item = res.Item as { channelId?: string; expiresAt?: number } | undefined;
  if (!item?.channelId) return err("Validation", "Invalid or already-used OAuth state");
  if ((item.expiresAt ?? 0) < Math.floor(Date.now() / 1000)) {
    return err("Validation", "OAuth state expired");
  }

  if (!deps.fixtureMode) {
    return err("NotImplemented", "YouTube OAuth token exchange is not implemented", {
      code: "NOT_IMPLEMENTED",
    });
  }

  await deps.doc.send(
    new PutCommand({
      TableName: deps.youtubeLinkTable,
      Item: {
        channelId: item.channelId,
        ytChannelId: `yt-${item.channelId}`,
        status: "linked",
        source: "fixture",
        linkedAt: Date.now(),
      },
    }),
  );

  await deps.doc.send(
    new DeleteCommand({
      TableName: deps.oauthStateTable,
      Key: { state },
    }),
  );

  return ok({ channelId: item.channelId, source: "fixture" });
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
  await deps.doc.send(new PutCommand({ TableName: deps.channelMetricTable, Item: chRow }));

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
  await deps.doc.send(new PutCommand({ TableName: deps.videoMetricTable, Item: vRow }));
  return ok({ synced: true, rows: 2 });
}

export async function listChannelMetrics(
  deps: InsightsDeps,
  channelId: string,
  range?: DateRange,
): Promise<LayerResponse<ChannelMetricRow[]>> {
  const query = applyDateRange("channelId = :cid", { ":cid": channelId }, range);
  const rows = await queryAll<ChannelMetricRow>(deps.doc, {
    TableName: deps.channelMetricTable,
    ...query,
  });
  return ok(rows);
}

export async function listVideoMetrics(
  deps: InsightsDeps,
  videoId: string,
  range?: DateRange,
): Promise<LayerResponse<VideoMetricRow[]>> {
  const query = applyDateRange("videoId = :vid", { ":vid": videoId }, range);
  const rows = await queryAll<VideoMetricRow>(deps.doc, {
    TableName: deps.videoMetricTable,
    IndexName: "byVideoDate",
    ...query,
  });
  return ok(rows);
}

export async function listAllMetrics(
  deps: InsightsDeps,
  input: { channelIds?: string[]; from?: string; to?: string } = {},
): Promise<LayerResponse<{
  channelRows: ChannelMetricRow[];
  videoRows: VideoMetricRow[];
}>> {
  const channelIds = input.channelIds ?? [];
  const range: DateRange = { from: input.from, to: input.to };
  const channelRows: ChannelMetricRow[] = [];
  const videoRows: VideoMetricRow[] = [];

  for (const channelId of channelIds) {
    const chQuery = applyDateRange("channelId = :cid", { ":cid": channelId }, range);
    const vidQuery = applyDateRange("channelId = :cid", { ":cid": channelId }, range);
    const [ch, vid] = await Promise.all([
      queryAll<ChannelMetricRow>(deps.doc, {
        TableName: deps.channelMetricTable,
        ...chQuery,
      }),
      queryAll<VideoMetricRow>(deps.doc, {
        TableName: deps.videoMetricTable,
        IndexName: "byChannelDate",
        ...vidQuery,
      }),
    ]);
    channelRows.push(...ch);
    videoRows.push(...vid);
  }

  return ok({ channelRows, videoRows });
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
