// External AWS DynamoDB, S3, and presigner clients
import {
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Shared response helpers and metadata types
import { err, ok, type LastEditor, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain video types and DTO projection
import { toVideoDto, type CostEntry, type VideoDto, type VideoRecord, type VideoStatus } from "@vf/production/domain/video";

// Presign an S3 asset key for 15 minutes
async function presignKey(s3: S3Client, bucket: string, key?: string): Promise<string | undefined> {
  if (!key || !bucket) return undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
}

// Conditionally create a queued Video record (id = pitchId) for idempotent EventBridge consumption
export async function createQueuedVideo(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; pitchId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ created: boolean }>> {
  const now = Date.now();
  const record: VideoRecord = {
    owner: ctx.ownerId,
    channelId: input.channelId,
    id: input.pitchId,
    pitchId: input.pitchId,
    status: "queued",
    steps: {},
    costEntries: [],
    reviewComments: [],
    createdAt: now,
    timestamp: now,
    lastEditor: "workflow",
  };
  try {
    await doc.send(
      new PutCommand({
        TableName: tableName,
        Item: record,
        ConditionExpression: "attribute_not_exists(id)",
      }),
    );
    return ok({ created: true });
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
      return ok({ created: false });
    }
    throw error;
  }
}

export async function setExecutionArn(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; id: string; executionArn: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression: "SET executionArn = :arn, #ts = :now",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: { ":arn": input.executionArn, ":now": Date.now() },
    }),
  );
  return ok({ ok: true });
}

export async function updateVideoStatus(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; id: string; status: VideoStatus },
): Promise<LayerResponse<{ ok: boolean }>> {
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression: "SET #st = :st, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": input.status,
        ":now": Date.now(),
        ":ed": "workflow" satisfies LastEditor,
      },
    }),
  );
  return ok({ ok: true });
}

export async function setQueuedForRetry(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; id: string; executionArn: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression: "SET #st = :st, executionArn = :arn, #ts = :now, lastEditor = :ed REMOVE failure",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "queued",
        ":arn": input.executionArn,
        ":now": Date.now(),
        ":ed": "api" satisfies LastEditor,
      },
    }),
  );
  return ok({ ok: true });
}

export async function markVideoFailed(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; id: string; step: string; message: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression: "SET #st = :st, failure = :fail, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "failed",
        ":fail": { step: input.step, message: input.message },
        ":now": Date.now(),
        ":ed": "workflow" satisfies LastEditor,
      },
    }),
  );
  return ok({ failed: true });
}

// List videos owned by the caller with optional channelId and status filters
export async function listVideos(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId?: string; status?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto[]>> {
  const res = input.channelId
    ? await doc.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: "channelId = :cid",
          ExpressionAttributeValues: { ":cid": input.channelId },
        }),
      )
    : await doc.send(new ScanCommand({ TableName: tableName }));

  const rows = ((res.Items ?? []) as VideoRecord[])
    .filter((r) => r.owner === ctx.ownerId)
    .filter((r) => (input.status ? r.status === input.status : true))
    .sort((a, b) => b.createdAt - a.createdAt);

  return ok(rows.map((r) => toVideoDto(r)));
}

// Find a video by id owned by the caller and attach presigned package URLs
export async function getVideoById(
  doc: DynamoDBDocumentClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const res = await doc.send(new ScanCommand({ TableName: tableName }));
  const hit = ((res.Items ?? []) as VideoRecord[]).find((r) => r.id === id && r.owner === ctx.ownerId);
  if (!hit) return err("NotFound", `Video "${id}" not found`);

  const videoUrl = await presignKey(s3, bucket, hit.package?.videoKey);
  const thumbUrl = await presignKey(s3, bucket, hit.package?.thumbKey);
  return ok(toVideoDto(hit, { videoUrl, thumbUrl }));
}

// Collect cost entries across videos for domain cost aggregation
export async function listCostEntries(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ entries: CostEntry[] }>> {
  const videos = await listVideos(doc, tableName, { channelId: input.channelId }, ctx);
  if (!videos.ok) return videos;
  const entries: CostEntry[] = [];
  for (const v of videos.data) {
    entries.push(...(v.costEntries ?? []));
  }
  return ok({ entries });
}
