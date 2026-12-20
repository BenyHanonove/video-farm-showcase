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
import { toChannelDto } from "@vf/channels/domain/channel/channel.rules";
import { type ChannelBible } from "@vf/channels/domain/bible/bible.types";
import { type ChannelDto, type ChannelRecord, type ValidatedCreateChannel } from "@vf/channels/domain/channel/channel.types";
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
    youtubeLinked: false,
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

// Mark bibleStatus as generating (refusing concurrent generation and demoting active channels to draft)
export async function setBibleGenerating(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const hasOcc = typeof input.timestamp === "number";
  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);

  const res = await model.update(
    { owner: ctx.ownerId, id: input.id },
    {
      UpdateExpression: "SET bibleStatus = :generating, #st = :draft, #ts = :now, lastEditor = :ed",
      ConditionExpression: hasOcc
        ? "attribute_exists(id) AND bibleStatus <> :generating AND #ts = :expectedTs"
        : "attribute_exists(id) AND bibleStatus <> :generating",
      ExpressionAttributeNames: { "#st": "status", "#ts": "timestamp" },
      ExpressionAttributeValues: {
        ":generating": "generating",
        ":draft": "draft",
        ":now": now,
        ":ed": "api" satisfies LastEditor,
        ...(hasOcc ? { ":expectedTs": input.timestamp } : {}),
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) {
    if (res.error.type === "Conflict") {
      return err("Conflict", "Bible generation already in progress");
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

// Approve a ready bible and transition channel status to active
export async function approveBible(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, ChannelTableSchema);

  const res = await model.update(
    { owner: ctx.ownerId, id: input.id },
    {
      UpdateExpression: "SET bibleStatus = :approved, #st = :active, #ts = :now, lastEditor = :ed",
      ConditionExpression: "attribute_exists(id) AND #ts = :expectedTs AND bibleStatus = :ready",
      ExpressionAttributeNames: { "#ts": "timestamp", "#st": "status" },
      ExpressionAttributeValues: {
        ":approved": "approved",
        ":active": "active",
        ":ready": "ready",
        ":now": now,
        ":ed": "api" satisfies LastEditor,
        ":expectedTs": input.timestamp,
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) {
    if (res.error.type === "Conflict") {
      return err("Conflict", "Bible must be ready and timestamp must match");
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
