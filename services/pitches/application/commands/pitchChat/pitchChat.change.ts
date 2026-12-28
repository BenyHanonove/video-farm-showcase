// Shared invoker port, chat rules and response helpers
import {
  err,
  ok,
  planChatChange,
  type ChatMessageDto,
  type Invoker,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Domain types and the pitch fields a chat may change
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import { pitchChangesOf, pitchChatFields } from "@vf/pitches/domain/pitchChat.domain";

interface ChangeInput {
  id: string;
  messageId: string;
}
type ChangeResult = LayerResponse<{ message: ChatMessageDto; pitch: PitchDto }>;

// Write a proposal's new or old values with the owner's own edit command, then mark the message
async function changePitch(invoker: Invoker, input: ChangeInput, action: "apply" | "undo", ctx: RequestContext): Promise<ChangeResult> {
  const { id, messageId } = input;
  const found = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id }, ctx);
  if (!found.ok) return found;
  if (found.data.status !== "pending_review") return err("Conflict", "Only a pitch in review can be changed");
  const message = await invoker.call<ChatMessageDto>("infrastructure", "pitchChat.getMessage", { id, messageId }, ctx);
  if (!message.ok) return message;

  const values = planChatChange(message.data, action, pitchChatFields(found.data));
  if (!values.ok) return values;
  // The timestamp makes a concurrent edit or a double click lose
  const pitch = await invoker.call<PitchDto>(
    "infrastructure",
    "pitchRepo.update",
    { ...pitchChangesOf(values.data), id, timestamp: found.data.timestamp },
    ctx,
  );
  if (!pitch.ok) return pitch;
  const mark = action === "apply" ? "appliedAt" : "revertedAt";
  const marked = await invoker.call<ChatMessageDto>("infrastructure", "pitchChat.mark", { id, messageId, mark }, ctx);
  return marked.ok ? ok({ message: marked.data, pitch: pitch.data }) : marked;
}

// Apply a proposal from the chat
export async function applyPitchChatCommand(invoker: Invoker, input: ChangeInput, ctx: RequestContext): Promise<ChangeResult> {
  return changePitch(invoker, input, "apply", ctx);
}

// Put back the values an applied proposal replaced
export async function undoPitchChatCommand(invoker: Invoker, input: ChangeInput, ctx: RequestContext): Promise<ChangeResult> {
  return changePitch(invoker, input, "undo", ctx);
}
