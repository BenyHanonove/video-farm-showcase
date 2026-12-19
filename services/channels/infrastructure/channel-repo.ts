// External AWS DynamoDB DocumentClient commands
import {
  QueryCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";

// Shared ID generator, response helpers, and logger
import { err, logger, newId, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types and DTO projection
import {
  toChannelDto,
  type ChannelDto,
  type ChannelRecord,
  type ValidatedCreateChannel,
} from "@vf/channels/domain/channel";

// Minimal send interface for DynamoDB unit testability
export interface DynamoSendClient {
  send(command: TransactWriteCommand | QueryCommand): Promise<{ Items?: unknown[] }>;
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
  const channels = items
    .filter((item) => typeof item.id === "string" && !item.id.startsWith("name#"))
    .map(toChannelDto);

  return ok(channels);
}

// Re-export concrete client type for composition root wiring
export type { DynamoDBDocumentClient };
