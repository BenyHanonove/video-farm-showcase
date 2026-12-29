// Shared invoker port, chat rules and response helpers
import {
  chatReply,
  err,
  ok,
  type ChatMessageDto,
  type ChatThreadDto,
  type ChannelContract,
  type ChatTurn,
  type Invoker,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Domain types and the resolved job step
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import { pitchChatFields } from "@vf/pitches/domain/pitchChat.domain";
import type { PitchStep } from "@vf/pitches/application/types/pitches.types";

// Background job: answer one owner message; a change is only proposed, never made
export async function runChatPitchJob(
  invoker: Invoker,
  input: { id: string; channelId: string; turnId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ answered: boolean }>> {
  const { id, channelId, turnId } = input;
  const turn = { id, channelId, turnId };
  // Conflict: another run has this turn, or it expired, so nothing may be paid
  const claimed = await invoker.call("infrastructure", "pitchChat.claim", turn, ctx);
  if (!claimed.ok) return claimed.error.type === "Conflict" ? ok({ answered: false }) : claimed;
  const fail = async (res: LayerResponse<never>) => {
    const text = "I could not answer this time. Please send your message again.";
    await invoker.call("infrastructure", "pitchChat.reply", { ...turn, text, failed: true }, ctx);
    return res;
  };

  const found = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id }, ctx);
  if (!found.ok) return fail(found);
  const channel = await invoker.call<ChannelContract>("infrastructure", "channelRead.get", { id: channelId }, ctx);
  if (!channel.ok) return fail(channel);
  const thread = await invoker.call<ChatThreadDto>("infrastructure", "pitchChat.get", { id }, ctx);
  if (!thread.ok) return fail(thread);
  if (thread.data.items.at(-1)?.id !== turnId) return fail(err("Upstream", "The message to answer was not found"));
  const step = await invoker.call<PitchStep>("infrastructure", "aiRead.resolveStep", { channelId, step: "revision", promptKey: "chat" }, ctx);
  if (!step.ok) return fail(step);

  // The old values are taken from the pitch the model saw, so a later edit blocks the apply
  const pitch = found.data;
  const fields = pitchChatFields(pitch);
  const { status, title, brief, summary, productionPrompt, targetMinutes, research } = pitch;
  const answer = await invoker.call<ChatTurn>("infrastructure", "ai.chatPitch", {
    state: JSON.stringify({ status, title, brief, summary, productionPrompt, targetMinutes, researchNotes: research?.notes }),
    ...(channel.data.bible ? { background: JSON.stringify({ channelBible: channel.data.bible }) } : {}),
    fields: Object.entries(fields).map(([name, { description }]) => ({ name, description })),
    messages: thread.data.items,
    ...step.data,
  }, ctx);
  if (!answer.ok) return fail(answer);

  const saved = await invoker.call<ChatMessageDto>("infrastructure", "pitchChat.reply", { ...turn, ...chatReply(answer.data, fields) }, ctx);
  if (!saved.ok) return saved.error.type === "Conflict" ? ok({ answered: false }) : saved;
  return ok({ answered: true });
}
