// Shared chat types and response helpers
import {
  ChatMessageDtoSchema,
  err,
  isChatTurnRunning,
  ok,
  type ChatMessageDto,
  type ChatThreadDto,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Runtime CQRS read model
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Table schemas and the owner check
import {
  VideoChatTableSchema,
  VideoTableSchema,
  type VideoChatRecordContract,
} from "@vf/production/domain/production.contract";
import { findVideoRecord } from "@vf/production/infrastructure/video/read.repository";

// Strip the storage key
export function toChatMessageDto(record: VideoChatRecordContract): ChatMessageDto {
  return ChatMessageDtoSchema.strip().parse(record);
}

// The whole thread of a video, oldest first, and whether an answer is on its way
export async function getVideoChat(
  client: DynamoReadClient,
  videoTable: string,
  chatTable: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChatThreadDto>> {
  const found = await findVideoRecord(client, videoTable, id, ctx);
  if (!found.ok) return found;
  if (!found.data) return err("NotFound", `Video "${id}" not found`);

  // The turn is read before the messages: "not pending" must never come without the answer
  const video = await new DynamoReadModel(client, videoTable, VideoTableSchema).query({
    KeyConditionExpression: "channelId = :channelId AND id = :id",
    ExpressionAttributeValues: { ":channelId": found.data.channelId, ":id": id },
    ConsistentRead: true,
  });
  if (!video.ok) return video;
  const pending = isChatTurnRunning(video.data.items[0]?.chatTurn, Date.now());

  const model = new DynamoReadModel(client, chatTable, VideoChatTableSchema);
  const items: ChatMessageDto[] = [];
  let startKey: Record<string, string | number> | undefined;
  do {
    const page = await model.query({
      KeyConditionExpression: "videoId = :id",
      ExpressionAttributeValues: { ":id": id },
      ConsistentRead: true,
      ...(startKey ? { ExclusiveStartKey: startKey } : {}),
    });
    if (!page.ok) return page;
    items.push(...page.data.items.map(toChatMessageDto));
    startKey = page.data.lastEvaluatedKey;
  } while (startKey);
  return ok({ items, pending });
}

// One message; the caller checks that the video belongs to the owner
export async function getChatMessage(
  client: DynamoReadClient,
  chatTable: string,
  input: { id: string; messageId: string },
): Promise<LayerResponse<ChatMessageDto>> {
  const res = await new DynamoReadModel(client, chatTable, VideoChatTableSchema).get(
    { videoId: input.id, id: input.messageId },
    { consistent: true },
  );
  if (!res.ok) return res;
  if (!res.data) return err("NotFound", `Message "${input.messageId}" not found`);
  return ok(toChatMessageDto(res.data));
}
