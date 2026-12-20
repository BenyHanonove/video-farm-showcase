// Shared ID generator, response helpers, JSON types, and metadata types
import { err, newId, ok, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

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
  type PitchStatus,
} from "@vf/pitches/domain/pitch.domain";
import { PitchTableSchema, type PitchRecordContract } from "@vf/pitches/domain/pitches.contract";
import {
  findPitchById,
  getPitchRecordByKey,
} from "@vf/pitches/infrastructure/pitch/read.repository";

// Check whether an error or plain error-like object is a DynamoDB ConditionalCheckFailedException
function isConditionalFailure(cause: Error | { name?: string }): boolean {
  return cause.name === "ConditionalCheckFailedException";
}

// Atomically transition a pitch record with a DynamoDB ConditionExpression on current status and optional OCC timestamp
export async function transitionPitch(
  writeClient: DynamoWriteClient,
  tableName: string,
  key: { channelId: string; id: string },
  input: {
    from: readonly PitchStatus[];
    to: PitchStatus;
    expectedTimestamp?: number;
    set: Record<string, JsonValue | object>;
    requireExisting?: boolean;
  },
): Promise<LayerResponse<PitchRecordContract>> {
  const now = typeof input.set.timestamp === "number" ? input.set.timestamp : Date.now();
  const names: Record<string, string> = {
    "#st": "status",
    "#ts": "timestamp",
  };
  const values: Record<string, JsonValue | object> = {
    ":to": input.to,
    ":now": now,
  };
  const setClauses: string[] = ["#st = :to", "#ts = :now"];

  let idx = 0;
  for (const [attr, val] of Object.entries(input.set)) {
    if (attr === "status" || attr === "timestamp") continue;
    const nameKey = `#s${idx}`;
    const valKey = `:s${idx}`;
    names[nameKey] = attr;
    values[valKey] = val;
    setClauses.push(`${nameKey} = ${valKey}`);
    idx += 1;
  }

  const fromTokens = input.from.map((st, i) => {
    const token = `:f${i}`;
    values[token] = st;
    return token;
  });

  const condParts: string[] = [];
  if (input.requireExisting !== false) {
    condParts.push("attribute_exists(id)");
  }
  condParts.push(`#st IN (${fromTokens.join(", ")})`);
  if (input.expectedTimestamp !== undefined) {
    condParts.push("#ts = :ets");
    values[":ets"] = input.expectedTimestamp;
  }

  const model = new DynamoWriteModel(writeClient, tableName, PitchTableSchema);
  try {
    const res = await model.update(key, {
      UpdateExpression: `SET ${setClauses.join(", ")}`,
      ConditionExpression: condParts.join(" AND "),
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ReturnValues: "ALL_NEW",
    });
    if (!res.ok) {
      if (res.error.type === "Conflict") {
        return err("Conflict", "Pitch is no longer in the expected state");
      }
      return res;
    }
    if (res.data === null) {
      return err("Upstream", "Pitch update did not return updated item");
    }
    return ok(res.data);
  } catch (cause) {
    if (typeof cause === "object" && cause !== null && isConditionalFailure(cause as { name?: string })) {
      return err("Conflict", "Pitch is no longer in the expected state");
    }
    throw cause;
  }
}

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
  readClient?: DynamoReadClient,
): Promise<LayerResponse<PitchDto>> {
  const now = Date.now();
  let createdAt = now;
  if (readClient) {
    const existing = await getPitchRecordByKey(readClient, tableName, input.channelId, input.id);
    if (!existing.ok) return existing;
    if (existing.data) {
      createdAt = existing.data.createdAt;
    }
  }

  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: input.channelId, id: input.id },
    {
      from: ["generating"],
      to: "pending_review",
      requireExisting: true,
      set: {
        statusCreatedAt: `pending_review#${createdAt}`,
        title: input.title,
        brief: input.brief,
        topicKey: input.topicKey,
        conceptThumbKey: input.conceptThumbKey,
        revisions: [{ n: 1, title: input.title, brief: input.brief, conceptThumbKey: input.conceptThumbKey, at: now }],
        timestamp: now,
        lastEditor: "workflow",
      },
    },
  );
  if (!res.ok) return res;
  return ok(toPitchDto(res.data));
}

// Mark a pitch as failed with step and error message (from generating or revising)
export async function markPitchFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; id: string; step: string; message: string },
): Promise<LayerResponse<{ failed: boolean }>> {
  const now = Date.now();
  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: input.channelId, id: input.id },
    {
      from: ["generating", "revising"],
      to: "failed",
      set: {
        statusCreatedAt: `failed#${now}`,
        failure: { step: input.step, message: input.message },
        timestamp: now,
        lastEditor: "workflow",
      },
    },
  );
  if (!res.ok) return res;
  return ok({ failed: true });
}

// Transition pending_review -> revising with conditional OCC check
export async function setPitchRevising(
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

  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: existing.channelId, id: existing.id },
    {
      from: ["pending_review"],
      to: "revising",
      expectedTimestamp: input.timestamp,
      set: {
        statusCreatedAt: `revising#${existing.createdAt}`,
        lastEditor: "api",
      },
    },
  );
  if (!res.ok) return res;
  return ok(toPitchDto(res.data));
}

// Save revised pitch and transition revising -> pending_review atomically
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

  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: input.channelId, id: input.id },
    {
      from: ["revising"],
      to: "pending_review",
      set: {
        statusCreatedAt: `pending_review#${rec.createdAt}`,
        revision: input.revision,
        title: input.title,
        brief: input.brief,
        conceptThumbKey: input.conceptThumbKey,
        revisions,
        timestamp: now,
        lastEditor: "workflow",
      },
    },
  );
  if (!res.ok) return res;
  return ok(toPitchDto(res.data));
}

// Approve a pending_review pitch atomically with optional OCC timestamp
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

  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: existing.channelId, id: existing.id },
    {
      from: ["pending_review"],
      to: "approved",
      expectedTimestamp: input.timestamp,
      set: {
        statusCreatedAt: `approved#${existing.createdAt}`,
        lastEditor: "api",
      },
    },
  );
  if (!res.ok) return res;
  return ok(toPitchDto(res.data));
}

// Reject a pending_review pitch atomically while keeping topicKey for dedupe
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

  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: existing.channelId, id: existing.id },
    {
      from: ["pending_review"],
      to: "rejected",
      expectedTimestamp: input.timestamp,
      set: {
        statusCreatedAt: `rejected#${existing.createdAt}`,
        rejectReason: input.reason ?? "",
        lastEditor: "api",
      },
    },
  );
  if (!res.ok) return res;
  return ok(toPitchDto(res.data));
}

// Revert a revising pitch back to pending_review when dispatch or revision fails
export async function revertRevising(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { id: string; channelId?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  let existing: PitchRecordContract | null = null;
  if (input.channelId) {
    const rec = await getPitchRecordByKey(readClient, tableName, input.channelId, input.id);
    if (!rec.ok) return rec;
    existing = rec.data;
  } else {
    const found = await findPitchById(readClient, tableName, input.id, ctx);
    if (!found.ok) return found;
    existing = found.data;
  }
  if (!existing) return err("NotFound", `Pitch "${input.id}" not found`);

  const res = await transitionPitch(
    writeClient,
    tableName,
    { channelId: existing.channelId, id: existing.id },
    {
      from: ["revising"],
      to: "pending_review",
      set: {
        statusCreatedAt: `pending_review#${existing.createdAt}`,
        lastEditor: "workflow",
      },
    },
  );
  if (!res.ok) return res;
  return ok(toPitchDto(res.data));
}
