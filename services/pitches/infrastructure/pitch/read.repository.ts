// External AWS S3 client and presigner
import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Shared response helpers and request context
import { err, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing PitchTableSchema validation on reads
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Domain pitch types, DTO projection, and table schema
import { toPitchDto, type PitchDto } from "@vf/pitches/domain/pitch.domain";
import { PitchTableSchema, type PitchRecordContract } from "@vf/pitches/domain/pitches.contract";

const PITCH_STATUSES = [
  "pending_review",
  "generating",
  "revising",
  "approved",
  "rejected",
  "failed",
] as const;

// Presign an S3 concept thumbnail key for 15 minutes
async function presignThumb(s3: S3Client, bucket: string, key?: string): Promise<string | undefined> {
  if (!key || !bucket) return undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
}

// Fetch the last 200 topicKeys for a channel for dedupe
export async function listTopicKeys(
  client: DynamoReadClient,
  tableName: string,
  channelId: string,
): Promise<LayerResponse<string[]>> {
  const model = new DynamoReadModel(client, tableName, PitchTableSchema);
  const res = await model.query({
    KeyConditionExpression: "channelId = :cid",
    ExpressionAttributeValues: { ":cid": channelId },
    Limit: 200,
  });
  if (!res.ok) return res;
  const topics = res.data.items
    .map((item) => item.topicKey)
    .filter((t): t is string => typeof t === "string" && t.length > 0);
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

// Find a pitch record owned by the caller using the byStatus GSI (validated by DynamoReadModel)
export async function findPitchById(
  client: DynamoReadClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<PitchRecordContract | null>> {
  const model = new DynamoReadModel(client, tableName, PitchTableSchema);
  for (const status of PITCH_STATUSES) {
    const res = await model.query({
      IndexName: "byStatus",
      KeyConditionExpression: "#owner = :owner AND begins_with(statusCreatedAt, :prefix)",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ctx.ownerId, ":prefix": `${status}#` },
    });
    if (!res.ok) return res;
    const hit = res.data.items.find((item) => item.id === id);
    if (hit) return ok(hit);
  }
  return ok(null);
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

// List pitches by status (newest first) and optional channelId via byStatus GSI
export async function listPitches(
  client: DynamoReadClient,
  s3: S3Client,
  tableName: string,
  bucket: string,
  input: { status: string; channelId?: string; limit?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto[]>> {
  const model = new DynamoReadModel(client, tableName, PitchTableSchema);
  const res = await model.query({
    IndexName: "byStatus",
    KeyConditionExpression: "#owner = :owner AND begins_with(statusCreatedAt, :prefix)",
    ExpressionAttributeNames: { "#owner": "owner" },
    ExpressionAttributeValues: { ":owner": ctx.ownerId, ":prefix": `${input.status}#` },
    ScanIndexForward: false,
    Limit: input.limit ?? 50,
  });
  if (!res.ok) return res;
  const rows = res.data.items.filter((r) =>
    input.channelId ? r.channelId === input.channelId : true,
  );
  const dtos: PitchDto[] = [];
  for (const row of rows) {
    dtos.push(toPitchDto(row, await presignThumb(s3, bucket, row.conceptThumbKey)));
  }
  return ok(dtos);
}
