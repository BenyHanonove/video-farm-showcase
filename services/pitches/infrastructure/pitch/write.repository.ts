// Shared ID generator, response helpers, and metadata types
import { err, newId, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read/write clients and write model
import {
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime";

// Domain pitch types, helpers, and table schema
import {
  appendPitchRevision,
  toPitchDto,
  type PitchBrief,
  type PitchDto,
} from "@vf/pitches/domain/pitch.domain";
import { PitchTableSchema, type PitchRecordContract } from "@vf/pitches/domain/pitches.contract";
import {
  findPitchById,
  getPitchRecordByKey,
} from "@vf/pitches/infrastructure/pitch/read.repository";

// Create N generating placeholder pitch records
export async function createPlaceholders(
  writeClient: DynamoWriteClient,
  tableName: string,
  channelId: string,
  count: number,
  ctx: RequestContext,
): Promise<LayerResponse<string[]>> {
  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = newId();
    const now = Date.now() + i;
    const record: PitchRecordContract = {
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
    const res = await model.put(record, {
      conditionExpression: "attribute_not_exists(id)",
    });
    if (!res.ok) return res;
    ids.push(id);
  }
  return ok(ids);
}

// Save generated pitch content and transition generating -> pending_review
export async function saveGeneratedPitch(
  writeClient: DynamoWriteClient,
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
  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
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
        ":ed": "workflow",
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Pitch update did not return updated item");
  return ok(toPitchDto(res.data));
}

// Mark a pitch as failed with step and error message
export async function markPitchFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; step: string; message: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, failure = :fail, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "failed",
        ":sca": `failed#${now}`,
        ":fail": { step: input.step, message: input.message },
        ":now": now,
        ":ed": "workflow",
      },
    },
  );
  if (!res.ok) return res;
  return ok({ failed: true });
}

// Transition pending_review -> revising with OCC check
export async function setPitchRevising(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const found = await findPitchById(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);
  if (existing.status !== "pending_review") return err("Conflict", "Pitch must be pending_review");
  if (input.timestamp && existing.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "revising",
        ":sca": `revising#${existing.createdAt}`,
        ":now": now,
        ":ed": "api",
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Pitch update did not return updated item");
  return ok(toPitchDto(res.data));
}

// Save revised pitch and return to pending_review
export async function savePitchRevision(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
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
  const current = await getPitchRecordByKey(readClient, tableName, input.channelId, input.id);
  if (!current.ok) return current;
  const rec = current.data;

  const now = Date.now();
  const revisions = appendPitchRevision(rec.revisions, {
    n: input.revision,
    title: input.title,
    brief: input.brief,
    conceptThumbKey: input.conceptThumbKey,
    comment: input.comment,
    at: now,
  });

  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const res = await model.update(
    { channelId: input.channelId, id: input.id },
    {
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
        ":ed": "workflow",
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Pitch update did not return updated item");
  return ok(toPitchDto(res.data));
}

// Approve a pending_review pitch with OCC check
export async function approvePitch(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const found = await findPitchById(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);
  if (existing.status !== "pending_review") return err("Conflict", "Pitch must be pending_review to approve");
  if (input.timestamp && existing.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "approved",
        ":sca": `approved#${existing.createdAt}`,
        ":now": now,
        ":ed": "api",
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Pitch update did not return updated item");
  return ok(toPitchDto(res.data));
}

// Reject a pending_review pitch while keeping topicKey for dedupe
export async function rejectPitch(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { id: string; timestamp?: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const found = await findPitchById(readClient, tableName, input.id, ctx);
  if (!found.ok) return found;
  const existing = found.data;
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);
  if (existing.status !== "pending_review") return err("Conflict", "Pitch must be pending_review to reject");
  if (input.timestamp && existing.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  const res = await model.update(
    { channelId: existing.channelId, id: existing.id },
    {
      UpdateExpression: "SET #st = :st, statusCreatedAt = :sca, rejectReason = :reason, #ts = :now, lastEditor = :ed",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":st": "rejected",
        ":sca": `rejected#${existing.createdAt}`,
        ":reason": input.reason ?? "",
        ":now": now,
        ":ed": "api",
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Pitch update did not return updated item");
  return ok(toPitchDto(res.data));
}
