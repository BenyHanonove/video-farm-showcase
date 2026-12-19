// External AWS DynamoDB, S3, and presigner clients
import {
  GetCommand,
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
): Promise<LayerResponse<{ created: boolean; attempt?: number }>> {
  const now = Date.now();
  const record: VideoRecord = {
    owner: ctx.ownerId,
    channelId: input.channelId,
    id: input.pitchId,
    pitchId: input.pitchId,
    status: "queued",
    attempt: 1,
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
    return ok({ created: true, attempt: 1 });
  } catch (error) {
    if (!(error instanceof Error && error.name === "ConditionalCheckFailedException")) {
      throw error;
    }
  }

  // Existing item: only restart if failed, and increment attempt so we never reuse an old execution name
  const existingRes = await doc.send(
    new GetCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.pitchId },
    }),
  );
  const existing = existingRes.Item as VideoRecord | undefined;
  if (!existing || existing.status !== "failed") {
    return ok({ created: false });
  }

  const nextAttempt = (existing.attempt ?? 1) + 1;
  try {
    await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { channelId: input.channelId, id: input.pitchId },
        ConditionExpression: "#st = :failed AND #ts = :prevTs",
        UpdateExpression:
          "SET #st = :queued, attempt = :attempt, createdAt = :now, #ts = :now, lastEditor = :ed REMOVE executionArn, failure",
        ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
        ExpressionAttributeValues: {
          ":failed": "failed",
          ":prevTs": existing.timestamp,
          ":queued": "queued",
          ":attempt": nextAttempt,
          ":now": now,
          ":ed": "workflow" satisfies LastEditor,
        },
      }),
    );
    return ok({ created: true, attempt: nextAttempt });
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
  input: { channelId: string; id: string; executionArn: string; attempt?: number },
): Promise<LayerResponse<{ ok: boolean }>> {
  const attemptSet = input.attempt !== undefined ? ", attempt = :attempt" : "";
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression: `SET #st = :st, executionArn = :arn, #ts = :now, lastEditor = :ed${attemptSet} REMOVE failure`,
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "queued",
        ":arn": input.executionArn,
        ":now": Date.now(),
        ":ed": "api" satisfies LastEditor,
        ...(input.attempt !== undefined ? { ":attempt": input.attempt } : {}),
      },
    }),
  );
  return ok({ ok: true });
}

// Transition queued -> failed conditional on status still being queued (start rollback / reconciler)
export async function markQueuedFailed(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; id: string; reason: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { channelId: input.channelId, id: input.id },
        ConditionExpression: "#st = :queued",
        UpdateExpression: "SET #st = :failed, failure = :fail, #ts = :now, lastEditor = :ed",
        ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
        ExpressionAttributeValues: {
          ":queued": "queued",
          ":failed": "failed",
          ":fail": { step: "start", message: input.reason },
          ":now": Date.now(),
          ":ed": "workflow" satisfies LastEditor,
        },
      }),
    );
    return ok({ failed: true });
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
      return ok({ failed: false });
    }
    throw error;
  }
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

// Find raw video record by id for OCC review transitions
async function findVideoRecord(
  doc: DynamoDBDocumentClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<VideoRecord | null> {
  const res = await doc.send(new ScanCommand({ TableName: tableName }));
  return ((res.Items ?? []) as VideoRecord[]).find((r) => r.id === id && r.owner === ctx.ownerId) ?? null;
}

// Approve an awaiting_approval video with OCC check
export async function approveVideo(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await findVideoRecord(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (existing.status !== "awaiting_approval") {
    return err("Conflict", `Video must be awaiting_approval to approve (status is "${existing.status}")`);
  }
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression: "SET #st = :st, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: { ":st": "approved", ":now": now, ":ed": "api" satisfies LastEditor },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toVideoDto(res.Attributes as VideoRecord));
}

// Append a review comment and move to changes_requested with OCC check
export async function addReviewComment(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; text: string; scope: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await findVideoRecord(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression:
        "SET #st = :st, reviewComments = list_append(if_not_exists(reviewComments, :empty), :c), #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "changes_requested",
        ":empty": [],
        ":c": [{ at: now, text: input.text, scope: input.scope }],
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toVideoDto(res.Attributes as VideoRecord));
}

// Reject a video (terminal) with OCC check
export async function rejectVideo(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; timestamp: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await findVideoRecord(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression: "SET #st = :st, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: { ":st": "rejected", ":now": now, ":ed": "api" satisfies LastEditor },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toVideoDto(res.Attributes as VideoRecord));
}

// Mark an approved video as published with its YouTube video ID
export async function markVideoPublished(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; youtubeVideoId: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await findVideoRecord(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Video "${input.id}" not found`);
  if (existing.status !== "approved") {
    return err("Conflict", `Video must be approved to mark published (status is "${existing.status}")`);
  }
  if (input.timestamp && existing.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression: "SET #st = :st, youtubeVideoId = :yt, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "published",
        ":yt": input.youtubeVideoId,
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toVideoDto(res.Attributes as VideoRecord));
}
