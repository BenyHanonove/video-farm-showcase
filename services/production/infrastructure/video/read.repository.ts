// External AWS DynamoDB, S3, and presigner clients
import {
  type GetCommand,
  type QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Shared response helpers and request context
import { err, ok, zodIssuesToJson, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing VideoTableSchema validation on reads
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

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

// Presign an S3 asset key for 15 minutes
async function presignKey(s3: S3Client, bucket: string, key?: string): Promise<string | undefined> {
  if (!key || !bucket) return undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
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

// Scan videos table and validate all returned rows
async function scanVideoRecords(
  client: VideoScanClient,
  tableName: string,
): Promise<LayerResponse<VideoRecordContract[]>> {
  const items: VideoRecordContract[] = [];
  let lastKey: Record<string, string | number> | undefined;
  do {
    const res = await client.send(
      new ScanCommand({
        TableName: tableName,
        ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
      }),
    );
    for (const raw of res.Items ?? []) {
      const parsed = parseScannedVideo(raw);
      if (!parsed.ok) return parsed;
      items.push(parsed.data);
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return ok(items);
}

// Find raw video record by id owned by caller for OCC transitions
export async function findVideoRecord(
  client: VideoScanClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<VideoRecordContract | null>> {
  const scanned = await scanVideoRecords(client, tableName);
  if (!scanned.ok) return scanned;
  const hit = scanned.data.find((r) => r.id === id && r.owner === ctx.ownerId) ?? null;
  return ok(hit);
}

// List videos owned by the caller with optional channelId and status filters
export async function listVideos(
  client: DynamoReadClient | VideoScanClient,
  tableName: string,
  input: { channelId?: string; status?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto[]>> {
  let rows: VideoRecordContract[];
  if (input.channelId) {
    const model = new DynamoReadModel(client, tableName, VideoTableSchema);
    const res = await model.query({
      KeyConditionExpression: "channelId = :cid",
      ExpressionAttributeValues: { ":cid": input.channelId },
    });
    if (!res.ok) return res;
    rows = res.data.items;
  } else {
    const scanned = await scanVideoRecords(client as VideoScanClient, tableName);
    if (!scanned.ok) return scanned;
    rows = scanned.data;
  }

  const filtered = rows
    .filter((r) => r.owner === ctx.ownerId)
    .filter((r) => (input.status ? r.status === input.status : true))
    .sort((a, b) => b.createdAt - a.createdAt);

  return ok(filtered.map((r) => toVideoDto(r as VideoRecord)));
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

  const videoUrl = await presignKey(s3, bucket, hit.package?.videoKey);
  const thumbUrl = await presignKey(s3, bucket, hit.package?.thumbKey);
  return ok(toVideoDto(hit as VideoRecord, { videoUrl, thumbUrl }));
}

// Collect cost entries across videos for domain cost aggregation
export async function listCostEntries(
  client: DynamoReadClient | VideoScanClient,
  tableName: string,
  input: { channelId?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ entries: CostEntry[] }>> {
  const videos = await listVideos(client, tableName, { channelId: input.channelId }, ctx);
  if (!videos.ok) return videos;
  const entries: CostEntry[] = [];
  for (const v of videos.data) {
    entries.push(...(v.costEntries ?? []));
  }
  return ok({ entries });
}
