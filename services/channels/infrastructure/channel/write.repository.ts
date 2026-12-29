// External AWS DynamoDB DocumentClient command for atomic uniqueness guard writes
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";

// Shared ID generator, response helpers, and logger
import { err, logger, newId, ok, type LastEditor, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read/write clients and write model
import {
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
} from "@vf/runtime";

// Domain types, revision helper, DTO projection, and table schema
import { appendBibleRevision } from "@vf/channels/domain/bible/bible.rules";
import { normalizeChannelNameKey, resolveChannelStatus, toChannelDto } from "@vf/channels/domain/channel/channel.rules";
import { type ChannelBible } from "@vf/channels/domain/bible/bible.types";
import { type ChannelDto, type ChannelRecord, type ChannelStatusAction, type UpdateChannelInput, type ValidatedCreateChannel } from "@vf/channels/domain/channel/channel.types";
import { ChannelTableSchema } from "@vf/channels/domain/channel/channel.schema";
import { getChannelRecord } from "@vf/channels/infrastructure/channel/read.repository";

// Create a channel and its per-owner name uniqueness guard item atomically
export async function putChannel(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: ValidatedCreateChannel,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const id = newId();
  const record: ChannelRecord = {
    owner: ctx.ownerId,
    id,
    name: input.name,
    language: input.language,
    nicheSeed: input.nicheSeed,
    status: "draft",
    bibleStatus: "none",
    artStyleId: input.artStyleId,
    ...(input.voiceId ? { voiceId: input.voiceId } : {}),
    createdAt: now,
    timestamp: now,
    lastEditor: "api",
  };

  const validated = ChannelTableSchema.recordSchema.safeParse(record);
  if (!validated.success) {
    return err("Validation", "Invalid channel record");
  }

  try {
    await writeClient.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: tableName,
              Item: { owner: ctx.ownerId, id: input.nameKey, channelId: id, createdAt: now },
              ConditionExpression: "attribute_not_exists(id)",
            },
          },
          {
            Put: {
              TableName: tableName,
              Item: validated.data,
              ConditionExpression: "attribute_not_exists(id)",
            },
          },
        ],
      }),
    );
  } catch (error) {
    if (error instanceof Error && error.name === "TransactionCanceledException") {
      return err("AlreadyExists", `Channel "${input.name}" already exists`);
    }
    logger.error(error instanceof Error ? error : new Error(String(error)), { op: "channelRepo.put", requestId: ctx.requestId });
    throw error;
  }

  return ok(toChannelDto(validated.data));
}

// Mark bibleStatus as generating: refuses concurrent runs and archived channels, demotes to draft but keeps paused
export async function setBibleGenerating(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const hasOcc = typeof input.timestamp === "number";
  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);
  const base = hasOcc
    ? "attribute_exists(id) AND bibleStatus <> :generating AND #ts = :expectedTs"
    : "attribute_exists(id) AND bibleStatus <> :generating";
  const attempt = (keepPaused: boolean) =>
    model.update(
      { owner: ctx.ownerId, id: input.id },
      {
        UpdateExpression: keepPaused
          ? "SET bibleStatus = :generating, #ts = :now, lastEditor = :ed"
          : "SET bibleStatus = :generating, #st = :draft, #ts = :now, lastEditor = :ed",
        ConditionExpression: keepPaused ? `${base} AND #st = :paused` : `${base} AND #st <> :paused AND #st <> :archived`,
        ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
        ExpressionAttributeValues: {
          ":generating": "generating",
          ...(keepPaused ? {} : { ":draft": "draft", ":archived": "archived" }),
          ":paused": "paused",
          ":now": now,
          ":ed": "api" satisfies LastEditor,
          ...(hasOcc ? { ":expectedTs": input.timestamp } : {}),
        },
        ReturnValues: "ALL_NEW",
      },
    );

  let res = await attempt(false);
  if (!res.ok && res.error.type === "Conflict") res = await attempt(true);
  if (!res.ok) {
    if (res.error.type === "Conflict") {
      return err("Conflict", "Bible generation already in progress, or the channel changed or is archived");
    }
    return res;
  }
  if (res.data === null) {
    return err("Upstream", "Channel update did not return updated item");
  }
  return ok(toChannelDto(res.data));
}

// Persist a generated, revised, or edited bible and append to revision history
export async function saveBible(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: {
    id: string;
    bible: ChannelBible;
    comment?: string;
    timestamp?: number;
    lastEditor: LastEditor;
    mode?: "job" | "edit";
  },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const mode = input.mode ?? (input.lastEditor === "workflow" ? "job" : "edit");
  const current = await getChannelRecord(readClient, tableName, input.id, ctx);
  if (!current.ok) return current;
  if (typeof input.timestamp === "number" && current.data.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }
  if (mode === "edit" && current.data.bibleStatus === "generating") {
    return err("Conflict", "Cannot edit bible while generation is in progress");
  }
  if (mode === "job" && current.data.bibleStatus !== "generating") {
    return err("Conflict", "Bible is not in generating state");
  }

  const now = Date.now();
  const revisions = appendBibleRevision(current.data.bibleRevisions, input.bible, input.comment, now);
  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);

  const statusCond = mode === "job" ? "bibleStatus = :generating" : "bibleStatus <> :generating";
  const res = await model.update(
    { owner: ctx.ownerId, id: input.id },
    {
      UpdateExpression: "SET bible = :bible, bibleRevisions = :revs, bibleStatus = :ready, #ts = :now, lastEditor = :ed",
      ConditionExpression: `#ts = :expectedTs AND ${statusCond}`,
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":bible": input.bible,
        ":revs": revisions,
        ":ready": "ready",
        ":generating": "generating",
        ":now": now,
        ":ed": input.lastEditor,
        ":expectedTs": current.data.timestamp,
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) {
    return err("Upstream", "Channel update did not return updated item");
  }
  return ok(toChannelDto(res.data));
}

// Approve a ready bible and activate the channel; a paused channel stays paused, an archived one is refused
export async function approveBible(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);
  const base = "attribute_exists(id) AND #ts = :expectedTs AND bibleStatus = :ready";
  const attempt = (keepPaused: boolean) =>
    model.update(
      { owner: ctx.ownerId, id: input.id },
      {
        UpdateExpression: keepPaused
          ? "SET bibleStatus = :approved, #ts = :now, lastEditor = :ed"
          : "SET bibleStatus = :approved, #st = :active, #ts = :now, lastEditor = :ed",
        ConditionExpression: keepPaused ? `${base} AND #st = :paused` : `${base} AND #st <> :paused AND #st <> :archived`,
        ExpressionAttributeNames: { "#ts": "timestamp", "#st": "status" },
        ExpressionAttributeValues: {
          ":approved": "approved",
          ...(keepPaused ? {} : { ":active": "active", ":archived": "archived" }),
          ":paused": "paused",
          ":ready": "ready",
          ":now": now,
          ":ed": "api" satisfies LastEditor,
          ":expectedTs": input.timestamp,
        },
        ReturnValues: "ALL_NEW",
      },
    );

  let res = await attempt(false);
  if (!res.ok && res.error.type === "Conflict") res = await attempt(true);
  if (!res.ok) {
    if (res.error.type === "Conflict") {
      return err("Conflict", "Bible must be ready, the timestamp must match and the channel must not be archived");
    }
    return res;
  }
  if (res.data === null) {
    return err("Upstream", "Channel update did not return updated item");
  }
  return ok(toChannelDto(res.data));
}

// Mark bibleStatus as failed conditionally from generating so failed jobs never leave channels stuck
export async function markBibleFailed(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { id: string; message: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);

  const res = await model.update(
    { owner: ctx.ownerId, id: input.id },
    {
      UpdateExpression: "SET bibleStatus = :failed, bibleError = :msg, #ts = :now, lastEditor = :ed",
      ConditionExpression: "attribute_exists(id) AND bibleStatus = :generating",
      ExpressionAttributeNames: { "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":failed": "failed",
        ":generating": "generating",
        ":msg": input.message.slice(0, 1000),
        ":now": now,
        ":ed": "workflow" satisfies LastEditor,
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) {
    return err("Upstream", "Channel update did not return updated item");
  }
  return ok(toChannelDto(res.data));
}

// Rename or edit a channel; a new name moves the uniqueness guard in the same transaction
export async function updateChannel(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: UpdateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const current = await getChannelRecord(readClient, tableName, input.id, ctx);
  if (!current.ok) return current;
  if (current.data.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const now = Date.now();
  const sets = ["#ts = :now", "lastEditor = :ed"];
  const names: Record<string, string> = { "#ts": "timestamp" };
  const values: Record<string, string | number> = {
    ":now": now,
    ":ed": "api" satisfies LastEditor,
    ":expectedTs": input.timestamp,
  };
  const next = { ...current.data, timestamp: now, lastEditor: "api" as const };
  if (input.name !== undefined) {
    sets.push("#name = :name");
    names["#name"] = "name";
    values[":name"] = input.name;
    next.name = input.name;
  }
  if (input.nicheSeed !== undefined) {
    sets.push("nicheSeed = :niche");
    values[":niche"] = input.nicheSeed;
    next.nicheSeed = input.nicheSeed;
  }
  if (input.artStyleId !== undefined) {
    sets.push("artStyleId = :style");
    values[":style"] = input.artStyleId;
    next.artStyleId = input.artStyleId;
  }
  if (input.voiceId !== undefined) {
    sets.push("voiceId = :voice");
    values[":voice"] = input.voiceId;
    next.voiceId = input.voiceId;
  }

  const validated = ChannelTableSchema.recordSchema.safeParse(next);
  if (!validated.success) return err("Validation", "Invalid channel record");

  const update = {
    UpdateExpression: `SET ${sets.join(", ")}`,
    ConditionExpression: "#ts = :expectedTs",
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };
  const key = { owner: ctx.ownerId, id: input.id };
  const oldNameKey = normalizeChannelNameKey(current.data.name);
  const newNameKey = normalizeChannelNameKey(next.name);

  // Same guard key (also a case-only rename): DynamoDB rejects two operations on one item, so update only
  if (oldNameKey === newNameKey) {
    const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);
    const res = await model.update(key, update);
    if (!res.ok) return res.error.type === "Conflict" ? err("Conflict", "Stale timestamp") : res;
    return ok(toChannelDto(validated.data));
  }

  try {
    await writeClient.send(
      new TransactWriteCommand({
        TransactItems: [
          { Delete: { TableName: tableName, Key: { owner: ctx.ownerId, id: oldNameKey } } },
          {
            Put: {
              TableName: tableName,
              Item: { owner: ctx.ownerId, id: newNameKey, channelId: input.id, createdAt: now },
              ConditionExpression: "attribute_not_exists(id)",
            },
          },
          { Update: { TableName: tableName, Key: key, ...update } },
        ],
      }),
    );
  } catch (error) {
    if (error instanceof Error && error.name === "TransactionCanceledException") {
      // Reasons are ordered like the items; the second one is the new name guard
      const reasons = (error as Error & { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons;
      if (reasons?.[1]?.Code === "ConditionalCheckFailed") {
        return err("AlreadyExists", `Channel "${next.name}" already exists`);
      }
      return err("Conflict", "Channel changed during the rename, try again");
    }
    logger.error(error instanceof Error ? error : new Error(String(error)), { op: "channelRepo.update", requestId: ctx.requestId });
    throw error;
  }

  return ok(toChannelDto(validated.data));
}

// Pause, resume, archive or unarchive; archiving keeps the name guard so unarchive always works
export async function setChannelStatus(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: { id: string; action: ChannelStatusAction; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const current = await getChannelRecord(readClient, tableName, input.id, ctx);
  if (!current.ok) return current;
  if (current.data.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");
  const target = resolveChannelStatus(input.action, current.data);
  if (!target.ok) return target;

  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);
  const res = await model.update(
    { owner: ctx.ownerId, id: input.id },
    {
      UpdateExpression: "SET #st = :status, #ts = :now, lastEditor = :ed",
      ConditionExpression: "#ts = :expectedTs",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":status": target.data,
        ":now": Date.now(),
        ":ed": "api" satisfies LastEditor,
        ":expectedTs": input.timestamp,
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res.error.type === "Conflict" ? err("Conflict", "Stale timestamp") : res;
  if (res.data === null) return err("Upstream", "Channel update did not return updated item");
  return ok(toChannelDto(res.data));
}
