// External AWS DynamoDB query command types
import { QueryCommand, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";

// Shared helpers
import { ok, type LayerResponse } from "@vf/shared";

// Runtime strict CQRS read model
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Domain table schemas and metric row types
import {
  ChannelMetricDailyTableSchema,
  OAuthStateTableSchema,
  VideoMetricDailyTableSchema,
  YoutubeLinkTableSchema,
  type OAuthStateRecord,
  type YoutubeLinkSummaryDto,
} from "@vf/youtube/domain/insights.contract";
import type { ChannelMetricRow, VideoMetricRow } from "@vf/youtube/domain/metrics.domain";

// Strict read-only dependencies for youtube queries (no upstream tables)
export interface InsightsReadDeps {
  doc: DynamoReadClient;
  youtubeLinkTable: string;
  oauthStateTable: string;
  channelMetricTable: string;
  videoMetricTable: string;
}

export interface DateRange {
  from?: string;
  to?: string;
}

// Paginated DynamoDB Query helper following LastEvaluatedKey until exhausted
export async function queryAll<T>(
  client: DynamoReadClient,
  params: QueryCommandInput,
): Promise<T[]> {
  const items: T[] = [];
  let lastKey: Record<string, string | number> | undefined;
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
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

// Append optional date range condition to a DynamoDB Query KeyConditionExpression
function applyDateRange(
  baseExpression: string,
  baseValues: Record<string, string | number>,
  range?: DateRange,
): {
  KeyConditionExpression: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues: Record<string, string | number>;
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

// Paginate through a DynamoReadModel query until LastEvaluatedKey is exhausted
async function queryModelAll<TRow>(
  runPage: (
    exclusiveStartKey?: Record<string, string | number>,
  ) => Promise<LayerResponse<{ items: TRow[]; lastEvaluatedKey?: Record<string, string | number> }>>,
): Promise<LayerResponse<TRow[]>> {
  const items: TRow[] = [];
  let lastKey: Record<string, string | number> | undefined;
  do {
    const res = await runPage(lastKey);
    if (!res.ok) return res;
    items.push(...res.data.items);
    lastKey = res.data.lastEvaluatedKey;
  } while (lastKey);
  return ok(items);
}

// List active YouTube channel links owned by `ownerId` via the byOwner GSI
export async function listOwnerYoutubeLinks(
  deps: Pick<InsightsReadDeps, "doc" | "youtubeLinkTable">,
  ownerId: string,
): Promise<LayerResponse<YoutubeLinkSummaryDto[]>> {
  const model = new DynamoReadModel(deps.doc, deps.youtubeLinkTable, YoutubeLinkTableSchema);
  const res = await queryModelAll((ExclusiveStartKey) =>
    model.query({
      IndexName: "byOwner",
      KeyConditionExpression: "#owner = :owner",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ownerId },
      ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
    }),
  );
  if (!res.ok) return res;
  const items = res.data
    .filter((row) => row.status === "linked")
    .map((row) => ({ channelId: row.channelId, linkedAt: row.linkedAt }));
  return ok(items);
}

// Load a single OAuth state token using DynamoReadModel
export async function getOAuthState(
  deps: Pick<InsightsReadDeps, "doc" | "oauthStateTable">,
  state: string,
): Promise<LayerResponse<OAuthStateRecord | null>> {
  const model = new DynamoReadModel(deps.doc, deps.oauthStateTable, OAuthStateTableSchema);
  return model.get({ state });
}

// List daily channel metrics for a channel within an optional date range
export async function listChannelMetrics(
  deps: Pick<InsightsReadDeps, "doc" | "channelMetricTable">,
  channelId: string,
  range?: DateRange,
): Promise<LayerResponse<ChannelMetricRow[]>> {
  const model = new DynamoReadModel(deps.doc, deps.channelMetricTable, ChannelMetricDailyTableSchema);
  const query = applyDateRange("channelId = :cid", { ":cid": channelId }, range);
  return queryModelAll((ExclusiveStartKey) =>
    model.query({
      ...query,
      ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
    }),
  );
}

// List daily video metrics for a video via byVideoDate GSI within an optional date range
export async function listVideoMetrics(
  deps: Pick<InsightsReadDeps, "doc" | "videoMetricTable">,
  videoId: string,
  range?: DateRange,
): Promise<LayerResponse<VideoMetricRow[]>> {
  const model = new DynamoReadModel(deps.doc, deps.videoMetricTable, VideoMetricDailyTableSchema);
  const query = applyDateRange("videoId = :vid", { ":vid": videoId }, range);
  return queryModelAll((ExclusiveStartKey) =>
    model.query({
      IndexName: "byVideoDate",
      ...query,
      ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
    }),
  );
}

// List daily channel and video metrics across multiple channels for summary aggregation
export async function listAllMetrics(
  deps: Pick<InsightsReadDeps, "doc" | "channelMetricTable" | "videoMetricTable">,
  input: { channelIds?: string[]; from?: string; to?: string } = {},
): Promise<LayerResponse<{
  channelRows: ChannelMetricRow[];
  videoRows: VideoMetricRow[];
}>> {
  const channelIds = input.channelIds ?? [];
  const range: DateRange = { from: input.from, to: input.to };
  const channelRows: ChannelMetricRow[] = [];
  const videoRows: VideoMetricRow[] = [];

  const chModel = new DynamoReadModel(deps.doc, deps.channelMetricTable, ChannelMetricDailyTableSchema);
  const vidModel = new DynamoReadModel(deps.doc, deps.videoMetricTable, VideoMetricDailyTableSchema);

  for (const channelId of channelIds) {
    const chQuery = applyDateRange("channelId = :cid", { ":cid": channelId }, range);
    const vidQuery = applyDateRange("channelId = :cid", { ":cid": channelId }, range);
    const [ch, vid] = await Promise.all([
      queryModelAll((ExclusiveStartKey) =>
        chModel.query({ ...chQuery, ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}) }),
      ),
      queryModelAll((ExclusiveStartKey) =>
        vidModel.query({
          IndexName: "byChannelDate",
          ...vidQuery,
          ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
        }),
      ),
    ]);
    if (!ch.ok) return ch;
    if (!vid.ok) return vid;
    channelRows.push(...ch.data);
    videoRows.push(...vid.data);
  }

  return ok({ channelRows, videoRows });
}
