// External AWS DynamoDB query command and S3 client/presigner
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Shared response helpers and request context
import { err, ok, parseJsonValue, type JsonValue, type LayerResponse, type PitchContract, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing PitchTableSchema validation on reads
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Domain pitch types, DTO projection, and table schema
import { toPitchContract, toPitchDto, type PitchDto } from "@vf/pitches/domain/pitch.domain";
import { PitchTableSchema, type PitchRecordContract } from "@vf/pitches/domain/pitches.contract";

const MAX_TOPIC_KEYS = 200;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

// Encode a DynamoDB ExclusiveStartKey as an opaque base64url cursor
function encodeCursor(key: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(key), "utf8").toString("base64url");
}

// Decode and validate a base64url pagination cursor
function decodeCursor(raw: string): Record<string, string | number> | null {
  if (!raw || raw.length > 2048 || !BASE64URL_RE.test(raw)) return null;
  let parsed: JsonValue;
  try {
    parsed = parseJsonValue(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed);
  if (entries.length === 0) return null;
  const out: Record<string, string | number> = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string" && typeof v !== "number") return null;
    out[k] = v;
  }
  return out;
}

// Presign an S3 concept thumbnail key for 15 minutes
async function presignThumb(s3: S3Client, bucket: string, key?: string): Promise<string | undefined> {
  if (!key || !bucket) return undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
}

// Fetch the newest 200 topicKeys for a channel for dedupe (descending, projected, paged)
export async function listTopicKeys(
  client: DynamoReadClient,
  tableName: string,
  channelId: string,
): Promise<LayerResponse<string[]>> {
  const topics: string[] = [];
  let exclusiveStartKey: Record<string, string | number> | undefined;

  while (topics.length < MAX_TOPIC_KEYS) {
    const res = await client.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "channelId = :cid",
        ExpressionAttributeValues: { ":cid": channelId },
        ScanIndexForward: false,
        ProjectionExpression: "topicKey",
        FilterExpression: "attribute_exists(topicKey)",
        Limit: MAX_TOPIC_KEYS - topics.length,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      }),
    );

    for (const item of res.Items ?? []) {
      const tk = (item as { topicKey?: JsonValue }).topicKey;
      if (typeof tk === "string" && tk.length > 0) {
        topics.push(tk);
        if (topics.length >= MAX_TOPIC_KEYS) break;
      }
    }

    if (!res.LastEvaluatedKey) break;
    exclusiveStartKey = res.LastEvaluatedKey;
  }

  return ok(topics);
}

// Fetch a single pitch record directly by primary key (channelId, id)
export async function getPitchRecordByKey(
  client: DynamoReadClient,
  tableName: string,
  channelId: string,
  id: string,
): Promise<LayerResponse<PitchRecordContract>> {
  const model = new DynamoReadModel(client, tableName, PitchTableSchema);
  const res = await model.get({ channelId, id });
  if (!res.ok) return res;
  if (res.data === null) return err("NotFound", `Pitch "${id}" not found`);
  return ok(res.data);
}

// Find a pitch record owned by the caller in one Query on the byId GSI
export async function findPitchById(
  client: DynamoReadClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<PitchRecordContract | null>> {
  const model = new DynamoReadModel(client, tableName, PitchTableSchema);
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

// Get a single pitch with a presigned concept thumbnail URL
export async function getPitchById(
  client: DynamoReadClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const found = await findPitchById(client, tableName, id, ctx);
  if (!found.ok) return found;
  if (!found.data) return err("NotFound", `Pitch "${id}" not found`);
  const url = await presignThumb(s3, bucket, found.data.conceptThumbKey);
  return ok(toPitchDto(found.data, url));
}

// The caller's pitch as other services see it; a pitch of another owner reads as missing
export async function getPitchContract(
  client: DynamoReadClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  input: { channelId: string; pitchId: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchContract>> {
  const found = await getPitchRecordByKey(client, tableName, input.channelId, input.pitchId);
  if (!found.ok) return found;
  if (found.data.owner !== ctx.ownerId) return err("NotFound", `Pitch "${input.pitchId}" not found`);
  return ok(toPitchContract(found.data, await presignThumb(s3, bucket, found.data.conceptThumbKey)));
}

// List pitches by status (newest first) with optional channelId filter and opaque cursor pagination
export async function listPitches(
  client: DynamoReadClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  input: { status: string; channelId?: string; limit?: number; cursor?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ items: PitchDto[]; nextCursor?: string }>> {
  let exclusiveStartKey: Record<string, string | number> | undefined;
  if (input.cursor !== undefined) {
    const decoded = decodeCursor(input.cursor);
    if (!decoded) return err("Validation", "Invalid cursor");
    exclusiveStartKey = decoded;
  }

  const limit = input.limit ?? 50;
  const model = new DynamoReadModel(client, tableName, PitchTableSchema);
  const collected: PitchRecordContract[] = [];
  let lastKey: Record<string, string | number> | undefined;

  while (collected.length < limit) {
    const res = await model.query({
      IndexName: "byStatus",
      KeyConditionExpression: "#owner = :owner AND begins_with(statusCreatedAt, :prefix)",
      ...(input.channelId ? { FilterExpression: "channelId = :cid" } : {}),
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: {
        ":owner": ctx.ownerId,
        ":prefix": `${input.status}#`,
        ...(input.channelId ? { ":cid": input.channelId } : {}),
      },
      ScanIndexForward: false,
      Limit: limit - collected.length,
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    });
    if (!res.ok) return res;

    for (const row of res.data.items) {
      if (!input.channelId || row.channelId === input.channelId) {
        collected.push(row);
        if (collected.length >= limit) break;
      }
    }

    lastKey = res.data.lastEvaluatedKey;
    if (!lastKey) break;
    exclusiveStartKey = lastKey;
  }

  const dtos: PitchDto[] = [];
  for (const row of collected) {
    dtos.push(toPitchDto(row, await presignThumb(s3, bucket, row.conceptThumbKey)));
  }

  return ok({
    items: dtos,
    ...(lastKey ? { nextCursor: encodeCursor(lastKey) } : {}),
  });
}
