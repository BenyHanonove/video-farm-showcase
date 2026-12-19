// External AWS DynamoDB DocumentClient commands
import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

// Shared ID generator, response helpers, and logger
import { err, logger, newId, ok, type LastEditor, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types, revision helper, and DTO projection
import {
  appendBibleRevision,
  toChannelDto,
  type ChannelBible,
  type ChannelDto,
  type ChannelRecord,
  type ValidatedCreateChannel,
} from "@vf/channels/domain/channel";

// Minimal send interface for DynamoDB unit testability
export interface DynamoSendClient {
  send(command: TransactWriteCommand | QueryCommand | GetCommand | UpdateCommand): Promise<{
    Items?: unknown[];
    Item?: unknown;
    Attributes?: unknown;
  }>;
}

// Create a channel and its per-owner name uniqueness guard item atomically
export async function putChannel(
  doc: DynamoSendClient,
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

  try {
    await doc.send(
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
              Item: record,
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
    logger.error(error, { op: "channelRepo.put", requestId: ctx.requestId });
    throw error;
  }

  return ok(toChannelDto(record));
}

// Fetch a single channel record belonging to the caller
export async function getChannelRecord(
  doc: DynamoSendClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelRecord>> {
  const res = await doc.send(
    new GetCommand({
      TableName: tableName,
      Key: { owner: ctx.ownerId, id },
    }),
  );
  if (!res.Item) return err("NotFound", `Channel "${id}" not found`);
  return ok(res.Item as ChannelRecord);
}

export async function getChannel(
  doc: DynamoSendClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const record = await getChannelRecord(doc, tableName, id, ctx);
  if (!record.ok) return record;
  return ok(toChannelDto(record.data));
}

// Query all channel items for the owner, excluding name# guard items
export async function listChannels(
  doc: DynamoSendClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto[]>> {
  const res = await doc.send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: "#owner = :owner",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ctx.ownerId },
    }),
  );
  const items = (res.Items ?? []) as ChannelRecord[];
  return ok(items.filter((item) => typeof item.id === "string" && !item.id.startsWith("name#")).map(toChannelDto));
}

// Mark bibleStatus as generating with optional OCC check on timestamp
export async function setBibleGenerating(
  doc: DynamoSendClient,
  tableName: string,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  const hasOcc = typeof input.timestamp === "number";
  try {
    const res = await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { owner: ctx.ownerId, id: input.id },
        UpdateExpression: "SET bibleStatus = :gen, #ts = :now, lastEditor = :ed",
        ConditionExpression: hasOcc ? "attribute_exists(id) AND #ts = :expectedTs" : "attribute_exists(id)",
        ExpressionAttributeNames: { "#ts": "timestamp" },
        ExpressionAttributeValues: {
          ":gen": "generating",
          ":now": now,
          ":ed": "api" satisfies LastEditor,
          ...(hasOcc ? { ":expectedTs": input.timestamp } : {}),
        },
        ReturnValues: "ALL_NEW",
      }),
    );
    return ok(toChannelDto(res.Attributes as ChannelRecord));
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
      return err(hasOcc ? "Conflict" : "NotFound", hasOcc ? "Stale timestamp" : `Channel "${input.id}" not found`);
    }
    throw error;
  }
}

// Persist a generated, revised, or edited bible and append to revision history
export async function saveBible(
  doc: DynamoSendClient,
  tableName: string,
  input: { id: string; bible: ChannelBible; comment?: string; timestamp?: number; lastEditor: LastEditor },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const current = await getChannelRecord(doc, tableName, input.id, ctx);
  if (!current.ok) return current;
  if (typeof input.timestamp === "number" && current.data.timestamp !== input.timestamp) {
    return err("Conflict", "Stale timestamp");
  }

  const now = Date.now();
  const revisions = appendBibleRevision(current.data.bibleRevisions, input.bible, input.comment, now);
  try {
    const res = await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { owner: ctx.ownerId, id: input.id },
        UpdateExpression: "SET bible = :bible, bibleRevisions = :revs, bibleStatus = :ready, #ts = :now, lastEditor = :ed",
        ConditionExpression: "#ts = :expectedTs",
        ExpressionAttributeNames: { "#ts": "timestamp" },
        ExpressionAttributeValues: {
          ":bible": input.bible,
          ":revs": revisions,
          ":ready": "ready",
          ":now": now,
          ":ed": input.lastEditor,
          ":expectedTs": current.data.timestamp,
        },
        ReturnValues: "ALL_NEW",
      }),
    );
    return ok(toChannelDto(res.Attributes as ChannelRecord));
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
      return err("Conflict", "Stale timestamp");
    }
    throw error;
  }
}

// Approve a ready bible and transition channel status to active
export async function approveBible(
  doc: DynamoSendClient,
  tableName: string,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const now = Date.now();
  try {
    const res = await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { owner: ctx.ownerId, id: input.id },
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
      }),
    );
    return ok(toChannelDto(res.Attributes as ChannelRecord));
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
      return err("Conflict", "Bible must be ready and timestamp must match");
    }
    throw error;
  }
}
