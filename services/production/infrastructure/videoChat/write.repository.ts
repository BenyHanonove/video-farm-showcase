// Shared chat types, limits and response helpers
import {
  CHAT_TURN_MS,
  err,
  logger,
  newId,
  ok,
  type ChatMessageDto,
  type ChatMessageRecord,
  type LayerResponse,
} from "@vf/shared";

// Runtime CQRS write model
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Table schemas and the DTO mapper
import { VideoChatTableSchema, VideoTableSchema } from "@vf/production/domain/production.contract";
import { releaseAbandonedThumbnail } from "@vf/production/infrastructure/video/write.repository";
import { toChatMessageDto } from "@vf/production/infrastructure/videoChat/read.repository";

export interface TurnKey {
  channelId: string;
  id: string;
  turnId: string;
}

// Change the turn stored on the video; the video timestamp stays, so open editors do not conflict
async function updateTurn(
  client: DynamoWriteClient,
  videoTable: string,
  key: TurnKey,
  update: string,
  condition: string,
  values: Record<string, string | number | boolean | object>,
): Promise<LayerResponse<null>> {
  const res = await new DynamoWriteModel(client, videoTable, VideoTableSchema).update(
    { channelId: key.channelId, id: key.id },
    {
      UpdateExpression: update,
      ConditionExpression: `attribute_exists(id) AND (${condition})`,
      ExpressionAttributeValues: values,
    },
  );
  return res.ok ? ok(null) : res;
}

// Take the video's only turn, unless one is running
export async function startChatTurn(client: DynamoWriteClient, videoTable: string, key: TurnKey): Promise<LayerResponse<null>> {
  const now = Date.now();
  const res = await updateTurn(
    client,
    videoTable,
    key,
    "SET chatTurn = :turn",
    "attribute_not_exists(chatTurn) OR chatTurn.startedAt < :expired",
    { ":turn": { id: key.turnId, startedAt: now }, ":expired": now - CHAT_TURN_MS },
  );
  return !res.ok && res.error.type === "Conflict" ? err("Conflict", "The AI is still answering the last message") : res;
}

// Let one job run the turn: a retry, or a job that comes too late, must not pay
export async function claimChatTurn(client: DynamoWriteClient, videoTable: string, key: TurnKey): Promise<LayerResponse<null>> {
  const now = Date.now();
  return updateTurn(
    client,
    videoTable,
    key,
    "SET chatTurn.claimed = :true, chatTurn.startedAt = :now",
    "chatTurn.id = :turn AND attribute_not_exists(chatTurn.claimed) AND chatTurn.startedAt >= :expired",
    { ":true": true, ":now": now, ":turn": key.turnId, ":expired": now - CHAT_TURN_MS },
  );
}

// End a turn, but never a newer one
export async function endChatTurn(client: DynamoWriteClient, videoTable: string, key: TurnKey): Promise<LayerResponse<null>> {
  return updateTurn(client, videoTable, key, "REMOVE chatTurn", "chatTurn.id = :turn", { ":turn": key.turnId });
}

// Store one message
export async function addChatMessage(
  client: DynamoWriteClient,
  chatTable: string,
  input: { videoId: string; id: string } & Omit<ChatMessageRecord, "createdAt">,
): Promise<LayerResponse<ChatMessageDto>> {
  const res = await new DynamoWriteModel(client, chatTable, VideoChatTableSchema).put(
    { ...input, createdAt: Date.now() },
    { conditionExpression: "attribute_not_exists(id)" },
  );
  return res.ok ? ok(toChatMessageDto(res.data)) : res;
}

// Put a video back in review when its thumbnail job died, and tell the owner; Conflict while the job may still work
export async function expireThumbnail(
  client: DynamoWriteClient,
  videoTable: string,
  chatTable: string,
  key: { channelId: string; id: string },
): Promise<LayerResponse<{ ok: boolean }>> {
  const released = await releaseAbandonedThumbnail(client, videoTable, key);
  if (!released.ok) return released;
  // The run may have died before or after the picture was saved
  const text = "The new thumbnail stopped before it was finished. If the picture has not changed, please apply the change again.";
  const noted = await addChatMessage(client, chatTable, { videoId: key.id, id: newId(), role: "ai", target: "thumbnail", text, failed: true });
  // The video is usable again, so a lost note is only logged
  if (!noted.ok) logger.warn("Could not note an abandoned thumbnail in the chat", { videoId: key.id });
  return released;
}

// Store the AI's answer and end its turn; Conflict when a newer turn took over
export async function saveChatReply(
  client: DynamoWriteClient,
  videoTable: string,
  chatTable: string,
  input: TurnKey & Pick<ChatMessageRecord, "target" | "text" | "proposal" | "before" | "failed">,
): Promise<LayerResponse<ChatMessageDto>> {
  const { channelId, id, turnId, ...message } = input;
  const key = { channelId, id, turnId };
  // Renewing the turn first keeps a new one from starting in between
  const held = await updateTurn(client, videoTable, key, "SET chatTurn.startedAt = :now", "chatTurn.id = :turn", {
    ":now": Date.now(),
    ":turn": turnId,
  });
  if (!held.ok) return held;
  const saved = await addChatMessage(client, chatTable, { ...message, role: "ai", videoId: id, id: newId() });
  if (!saved.ok) return saved;
  const ended = await endChatTurn(client, videoTable, key);
  return ended.ok ? saved : ended;
}

// Mark a proposal applied, or an applied one reverted, exactly once
export async function markChatMessage(
  client: DynamoWriteClient,
  chatTable: string,
  input: { id: string; messageId: string; mark: "appliedAt" | "revertedAt" },
): Promise<LayerResponse<ChatMessageDto>> {
  const res = await new DynamoWriteModel(client, chatTable, VideoChatTableSchema).update(
    { videoId: input.id, id: input.messageId },
    {
      UpdateExpression: `SET ${input.mark} = :now`,
      ConditionExpression:
        input.mark === "appliedAt"
          ? "attribute_exists(id) AND attribute_not_exists(appliedAt)"
          : "attribute_exists(appliedAt) AND attribute_not_exists(revertedAt)",
      ExpressionAttributeValues: { ":now": Date.now() },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (!res.data) return err("Upstream", "Chat update did not return the message");
  return ok(toChatMessageDto(res.data));
}
