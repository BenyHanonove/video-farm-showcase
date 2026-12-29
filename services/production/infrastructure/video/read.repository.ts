// External AWS DynamoDB, S3, and presigner clients
import {
  type GetCommand,
  QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Shared response helpers and request context
import { err, ok, zodIssuesToJson, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing VideoTableSchema validation on reads
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Opaque pagination cursor helpers
import { decodeCursor, encodeCursor } from "@vf/production/infrastructure/video/cursor.helper";

// Download file names
import { attachmentName, videoFileName } from "@vf/production/domain/keys.domain";

// Domain video types, DTO projection, and table schema
import { toVideoDto, type CostEntry, type VideoDto, type VideoRecord } from "@vf/production/domain/video.domain";
import { VideoTableSchema, type VideoRecordContract } from "@vf/production/domain/production.contract";

type DynamoAttributeRecord = Record<string, object | string | number | boolean | null>;

// Read-only DynamoDB client allowing Get/Query/Scan (never write commands)
export interface VideoScanClient extends DynamoReadClient {
  send(command: GetCommand | QueryCommand | ScanCommand): Promise<{
    Item?: DynamoAttributeRecord;
    Items?: Array<DynamoAttributeRecord>;
    LastEvaluatedKey?: Record<string, string | number>;
  }>;
}

// Presign an S3 asset key for 15 minutes; a file name is what a saved copy gets
async function presignKey(s3: S3Client, bucket: string, key?: string, fileName?: string): Promise<string | undefined> {
  if (!key || !bucket) return undefined;
  const command = new GetObjectCommand({ Bucket: bucket, Key: key, ...(fileName ? { ResponseContentDisposition: attachmentName(fileName) } : {}) });
  return getSignedUrl(s3, command, { expiresIn: 900 });
}

// Validate a scanned item against VideoTableSchema.recordSchema
function parseScannedVideo(raw: DynamoAttributeRecord): LayerResponse<VideoRecordContract> {
  const parsed = VideoTableSchema.recordSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.length > 0 ? `${i.path.join(".")}: ` : ""}${i.message}`)
      .join("; ");
    return err("Upstream", `Video.scan: ${issues}`, { issues: zodIssuesToJson(parsed.error.issues) });
  }
  return ok(parsed.data);
}

// Read a single video record directly by primary key using DynamoReadModel
export async function getVideoRecordByKey(
  client: DynamoReadClient,
  tableName: string,
  channelId: string,
  id: string,
): Promise<LayerResponse<VideoRecordContract | null>> {
  const model = new DynamoReadModel(client, tableName, VideoTableSchema);
  return model.get({ channelId, id });
}

// Default and maximum page sizes for video listings
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 100;

// Collect owner-scoped video records page by page until `limit` items or exhaustion (Query by channel, else Scan)
async function collectVideoPage(
  client: VideoScanClient,
  tableName: string,
  input: { channelId?: string; status?: string; limit: number; startKey?: Record<string, string | number> },
  ctx: RequestContext,
): Promise<LayerResponse<{ rows: VideoRecordContract[]; lastKey?: Record<string, string | number> }>> {
  const rows: VideoRecordContract[] = [];
  let lastKey = input.startKey;
  const names: Record<string, string> = { "#owner": "owner" };
  const values: Record<string, string> = { ":o": ctx.ownerId };
  let filter = "#owner = :o";
  if (input.status) {
    names["#st"] = "status";
    values[":s"] = input.status;
    filter += " AND #st = :s";
  }
  do {
    const remaining = input.limit - rows.length;
    const res = await client.send(
      input.channelId
        ? new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: "channelId = :cid",
            FilterExpression: filter,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: { ...values, ":cid": input.channelId },
            Limit: remaining,
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          })
        : new ScanCommand({
            TableName: tableName,
            FilterExpression: filter,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: values,
            Limit: remaining,
            ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
          }),
    );
    for (const raw of res.Items ?? []) {
      const parsed = parseScannedVideo(raw);
      if (!parsed.ok) return parsed;
      rows.push(parsed.data);
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey && rows.length < input.limit);
  return ok(lastKey ? { rows, lastKey } : { rows });
}

// Find raw video record by id owned by caller in one Query on the byId GSI
export async function findVideoRecord(
  client: VideoScanClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<VideoRecordContract | null>> {
  const model = new DynamoReadModel(client, tableName, VideoTableSchema);
  const res = await model.query({
    IndexName: "byId",
    KeyConditionExpression: "id = :id",
    ExpressionAttributeValues: { ":id": id },
    Limit: 1,
  });
  if (!res.ok) return res;
  const hit = res.data.items[0];
  if (!hit || hit.owner !== ctx.ownerId) return ok(null);
  return ok(hit);
}

// List videos owned by the caller (newest first within a page) with optional channelId and status filters and an opaque cursor
export async function listVideos(
  client: DynamoReadClient | VideoScanClient,
  tableName: string,
  input: { channelId?: string; status?: string; limit?: number; cursor?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ items: VideoDto[]; nextCursor?: string }>> {
  const limit = Math.min(Math.max(1, input.limit ?? DEFAULT_LIST_LIMIT), MAX_LIST_LIMIT);
  let startKey: Record<string, string | number> | undefined;
  if (input.cursor !== undefined) {
    const decoded = decodeCursor(input.cursor);
    if (!decoded) return err("Validation", "Invalid cursor");
    startKey = decoded;
  }
  const page = await collectVideoPage(
    client as VideoScanClient,
    tableName,
    { ...(input.channelId ? { channelId: input.channelId } : {}), ...(input.status ? { status: input.status } : {}), limit, ...(startKey ? { startKey } : {}) },
    ctx,
  );
  if (!page.ok) return page;
  const items = page.data.rows
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => toVideoDto(r as VideoRecord));
  return ok(page.data.lastKey ? { items, nextCursor: encodeCursor(page.data.lastKey) } : { items });
}

// Find a video by id owned by the caller and attach presigned package URLs
export async function getVideoById(
  client: VideoScanClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const found = await findVideoRecord(client, tableName, id, ctx);
  if (!found.ok) return found;
  const hit = found.data;
  if (!hit) return err("NotFound", `Video "${id}" not found`);

  const videoUrl = await presignKey(s3, bucket, hit.package?.videoKey, `${videoFileName(hit.package?.title, hit.id)}.mp4`);
  const thumbUrl = await presignKey(s3, bucket, hit.package?.thumbKey);
  return ok(toVideoDto(hit as VideoRecord, { videoUrl, thumbUrl }));
}

// Collect cost entries across all pages of the caller's videos, optionally within [from, to] epoch milliseconds
export async function listCostEntries(
  client: DynamoReadClient | VideoScanClient,
  tableName: string,
  input: { channelId?: string; from?: number; to?: number },
  ctx: RequestContext,
): Promise<LayerResponse<{ entries: CostEntry[]; videos: number }>> {
  const entries: CostEntry[] = [];
  let videos = 0;
  let cursor: string | undefined;
  do {
    const page = await listVideos(
      client,
      tableName,
      { ...(input.channelId ? { channelId: input.channelId } : {}), limit: MAX_LIST_LIMIT, ...(cursor ? { cursor } : {}) },
      ctx,
    );
    if (!page.ok) return page;
    for (const v of page.data.items) {
      const inRange =
        (input.from === undefined || v.createdAt >= input.from) && (input.to === undefined || v.createdAt <= input.to);
      if (!inRange) continue;
      videos += 1;
      entries.push(...(v.costEntries ?? []));
    }
    cursor = page.data.nextCursor;
  } while (cursor);
  return ok({ entries, videos });
}
