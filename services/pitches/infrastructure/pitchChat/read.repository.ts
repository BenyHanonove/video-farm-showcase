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
  PitchChatTableSchema,
  PitchTableSchema,
  type PitchChatRecordContract,
} from "@vf/pitches/domain/pitches.contract";
import { findPitchById } from "@vf/pitches/infrastructure/pitch/read.repository";

// Strip the storage key
export function toChatMessageDto(record: PitchChatRecordContract): ChatMessageDto {
  return ChatMessageDtoSchema.strip().parse(record);
}

// The whole thread of a pitch, oldest first, and whether an answer is on its way
export async function getPitchChat(
  client: DynamoReadClient,
  pitchTable: string,
  chatTable: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChatThreadDto>> {
  const found = await findPitchById(client, pitchTable, id, ctx);
  if (!found.ok) return found;
  if (!found.data) return err("NotFound", `Pitch "${id}" not found`);

  // The turn is read before the messages: "not pending" must never come without the answer
  const pitch = await new DynamoReadModel(client, pitchTable, PitchTableSchema).query({
    KeyConditionExpression: "channelId = :channelId AND id = :id",
    ExpressionAttributeValues: { ":channelId": found.data.channelId, ":id": id },
    ConsistentRead: true,
  });
  if (!pitch.ok) return pitch;
  const pending = isChatTurnRunning(pitch.data.items[0]?.chatTurn, Date.now());

  const model = new DynamoReadModel(client, chatTable, PitchChatTableSchema);
  const items: ChatMessageDto[] = [];
  let startKey: Record<string, string | number> | undefined;
  do {
    const page = await model.query({
      KeyConditionExpression: "pitchId = :id",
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

// One message; the caller checks that the pitch belongs to the owner
export async function getChatMessage(
  client: DynamoReadClient,
  chatTable: string,
  input: { id: string; messageId: string },
): Promise<LayerResponse<ChatMessageDto>> {
  const res = await new DynamoReadModel(client, chatTable, PitchChatTableSchema).get(
    { pitchId: input.id, id: input.messageId },
    { consistent: true },
  );
  if (!res.ok) return res;
  if (!res.data) return err("NotFound", `Message "${input.messageId}" not found`);
  return ok(toChatMessageDto(res.data));
}
