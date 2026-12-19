// External AWS DynamoDB, S3, and presigner clients
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Shared ID generator, response helpers, and metadata types
import { err, newId, ok, type LastEditor, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch types and helpers
import {
  appendPitchRevision,
  toPitchDto,
  type PitchBrief,
  type PitchDto,
  type PitchRecord,
} from "@vf/pitches/domain/pitch";

// Presign an S3 concept thumbnail key for 15 minutes
async function presignThumb(s3: S3Client, bucket: string, key?: string): Promise<string | undefined> {
  if (!key || !bucket) return undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
}

// Create N generating placeholder pitch records
export async function createPlaceholders(
  doc: DynamoDBDocumentClient,
  tableName: string,
  channelId: string,
  count: number,
  ctx: RequestContext,
): Promise<LayerResponse<string[]>> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = newId();
    const now = Date.now() + i;
    const record: PitchRecord = {
      owner: ctx.ownerId,
      channelId,
      id,
      status: "generating",
      statusCreatedAt: `generating#${now}`,
      revision: 1,
      revisions: [],
      createdAt: now,
      timestamp: now,
      lastEditor: "api",
    };
    await doc.send(
      new PutCommand({
        TableName: tableName,
        Item: record,
        ConditionExpression: "attribute_not_exists(id)",
      }),
    );
    ids.push(id);
  }
  return ok(ids);
}

// Fetch the last 200 topicKeys for a channel for dedupe
export async function listTopicKeys(
  doc: DynamoDBDocumentClient,
  tableName: string,
  channelId: string,
): Promise<LayerResponse<string[]>> {
  const res = await doc.send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: "channelId = :cid",
      ExpressionAttributeValues: { ":cid": channelId },
      Limit: 200,
    }),
  );
  const topics = (res.Items ?? [])
    .map((item) => (item as PitchRecord).topicKey)
    .filter((t): t is string => typeof t === "string" && t.length > 0);
  return ok(topics);
}

// Find a pitch record owned by the caller using the byStatus GSI scan fallback on id
async function findPitchById(
  doc: DynamoDBDocumentClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<PitchRecord | null> {
  const statuses = ["pending_review", "generating", "revising", "approved", "rejected", "failed"];
  for (const status of statuses) {
    const res = await doc.send(
      new QueryCommand({
        TableName: tableName,
        IndexName: "byStatus",
        KeyConditionExpression: "#owner = :owner AND begins_with(statusCreatedAt, :prefix)",
        ExpressionAttributeNames: { "#owner": "owner" },
        ExpressionAttributeValues: { ":owner": ctx.ownerId, ":prefix": `${status}#` },
      }),
    );
    const hit = (res.Items ?? []).find((item) => (item as PitchRecord).id === id);
    if (hit) return hit as PitchRecord;
  }
  return null;
}

// Get a single pitch with a presigned concept thumbnail URL
export async function getPitchById(
  doc: DynamoDBDocumentClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const record = await findPitchById(doc, tableName, id, ctx);
  if (!record) return err("NotFound", `Pitch "${id}" not found`);
  const url = await presignThumb(s3, bucket, record.conceptThumbKey);
  return ok(toPitchDto(record, url));
}

// List pitches by status (newest first) and optional channelId
export async function listPitches(
  doc: DynamoDBDocumentClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  input: { status: string; channelId?: string; limit?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto[]>> {
  const res = await doc.send(
    new QueryCommand({
      TableName: tableName,
      IndexName: "byStatus",
      KeyConditionExpression: "#owner = :owner AND begins_with(statusCreatedAt, :prefix)",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ctx.ownerId, ":prefix": `${input.status}#` },
      ScanIndexForward: false,
      Limit: input.limit ?? 50,
    }),
  );
  const rows = ((res.Items ?? []) as PitchRecord[]).filter((r) =>
    input.channelId ? r.channelId === input.channelId : true,
  );
  const dtos: PitchDto[] = [];
  for (const row of rows) {
    dtos.push(toPitchDto(row, await presignThumb(s3, bucket, row.conceptThumbKey)));
  }
  return ok(dtos);
}

// Save generated pitch content and transition generating -> pending_review
export async function saveGeneratedPitch(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: {
    channelId: string;
    id: string;
    title: string;
    brief: PitchBrief;
    topicKey: string;
    conceptThumbKey: string;
  },
): Promise<LayerResponse<PitchDto>> {
  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression:
        "SET #st = :st, statusCreatedAt = :sca, title = :title, brief = :brief, topicKey = :tk, conceptThumbKey = :thumb, revisions = :revs, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "pending_review",
        ":sca": `pending_review#${now}`,
        ":title": input.title,
        ":brief": input.brief,
        ":tk": input.topicKey,
        ":thumb": input.conceptThumbKey,
        ":revs": [{ n: 1, title: input.title, brief: input.brief, conceptThumbKey: input.conceptThumbKey, at: now }],
        ":now": now,
        ":ed": "workflow" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toPitchDto(res.Attributes as PitchRecord));
}

// Mark a pitch as failed with step and error message
export async function markPitchFailed(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { channelId: string; id: string; step: string; message: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  const now = Date.now();
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, failure = :fail, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "failed",
        ":sca": `failed#${now}`,
        ":fail": { step: input.step, message: input.message },
        ":now": now,
        ":ed": "workflow" satisfies LastEditor,
      },
    }),
  );
  return ok({ failed: true });
}

// Transition pending_review -> revising with OCC check
export async function setPitchRevising(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const existing = await findPitchById(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);
  if (existing.status !== "pending_review") return err("Conflict", "Pitch must be pending_review");
  if (input.timestamp && existing.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "revising",
        ":sca": `revising#${existing.createdAt}`,
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toPitchDto(res.Attributes as PitchRecord));
}

// Save revised pitch and return to pending_review
export async function savePitchRevision(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: {
    channelId: string;
    id: string;
    revision: number;
    title: string;
    brief: PitchBrief;
    conceptThumbKey: string;
    comment: string;
  },
): Promise<LayerResponse<PitchDto>> {
  const current = await doc.send(new GetCommand({ TableName: tableName, Key: { channelId: input.channelId, id: input.id } }));
  const rec = current.Item as PitchRecord | undefined;
  if (!rec) return err("NotFound", `Pitch "${input.id}" not found`);

  const now = Date.now();
  const revisions = appendPitchRevision(rec.revisions, {
    n: input.revision,
    title: input.title,
    brief: input.brief,
    conceptThumbKey: input.conceptThumbKey,
    comment: input.comment,
    at: now,
  });

  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: input.channelId, id: input.id },
      UpdateExpression:
        "SET #st = :st, statusCreatedAt = :sca, revision = :rev, title = :title, brief = :brief, conceptThumbKey = :thumb, revisions = :revs, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "pending_review",
        ":sca": `pending_review#${rec.createdAt}`,
        ":rev": input.revision,
        ":title": input.title,
        ":brief": input.brief,
        ":thumb": input.conceptThumbKey,
        ":revs": revisions,
        ":now": now,
        ":ed": "workflow" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toPitchDto(res.Attributes as PitchRecord));
}

// Approve a pending_review pitch with OCC check
export async function approvePitch(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const existing = await findPitchById(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);
  if (existing.status !== "pending_review") return err("Conflict", "Pitch must be pending_review to approve");
  if (input.timestamp && existing.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "approved",
        ":sca": `approved#${existing.createdAt}`,
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toPitchDto(res.Attributes as PitchRecord));
}

// Reject a pending_review pitch while keeping topicKey for dedupe
export async function rejectPitch(
  doc: DynamoDBDocumentClient,
  tableName: string,
  input: { id: string; timestamp?: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const existing = await findPitchById(doc, tableName, input.id, ctx);
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);
  if (existing.status !== "pending_review") return err("Conflict", "Pitch must be pending_review to reject");
  if (input.timestamp && existing.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const res = await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { channelId: existing.channelId, id: existing.id },
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, rejectReason = :reason, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "rejected",
        ":sca": `rejected#${existing.createdAt}`,
        ":reason": input.reason ?? "",
        ":now": now,
        ":ed": "api" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    }),
  );
  return ok(toPitchDto(res.Attributes as PitchRecord));
}
