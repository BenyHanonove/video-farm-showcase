// Shared invoker port, job dispatcher, chat types and response helpers
import {
  dispatchAsyncJob,
  err,
  MAX_CHAT_TURNS,
  newId,
  type ChatMessageDto,
  type ChatThreadDto,
  type Invoker,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Domain rules and the channel check
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import { canChatAboutPitch } from "@vf/pitches/domain/pitchChat.domain";
import { requireActiveChannel } from "@vf/pitches/application/commands/pitch/pitch.dispatch";

// Store the owner's message and start the job that answers it
export async function sendPitchChatCommand(
  invoker: Invoker,
  input: { id: string; text: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChatMessageDto>> {
  const { id } = input;
  const pitch = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id }, ctx);
  if (!pitch.ok) return pitch;
  if (!canChatAboutPitch(pitch.data.status)) {
    return err("Conflict", `This pitch cannot be discussed (status is "${pitch.data.status}")`);
  }
  const { channelId } = pitch.data;
  const channel = await requireActiveChannel(invoker, channelId, ctx);
  if (!channel.ok) return channel;

  // The message id names the turn; only one turn runs per pitch, so the count below cannot change
  const turn = { id, channelId, turnId: newId() };
  const started = await invoker.call("infrastructure", "pitchChat.start", turn, ctx);
  if (!started.ok) return started;
  const stop = async (res: LayerResponse<never>) => {
    await invoker.call("infrastructure", "pitchChat.end", turn, ctx);
    return res;
  };

  const thread = await invoker.call<ChatThreadDto>("infrastructure", "pitchChat.get", { id }, ctx);
  if (!thread.ok) return stop(thread);
  if (thread.data.items.filter((message) => message.role === "owner").length >= MAX_CHAT_TURNS) {
    return stop(err("Policy", `A pitch chat is limited to ${MAX_CHAT_TURNS} messages`));
  }
  const message = await invoker.call<ChatMessageDto>(
    "infrastructure",
    "pitchChat.add",
    { pitchId: id, id: turn.turnId, role: "owner", text: input.text },
    ctx,
  );
  if (!message.ok) return stop(message);

  const dispatched = await dispatchAsyncJob(invoker, "pitches.job.chat", turn, ctx);
  if (!dispatched.ok) {
    // The message is already in the thread, so the thread also says that it got no answer
    await invoker.call(
      "infrastructure",
      "pitchChat.reply",
      { ...turn, text: "I could not start answering. Please send your message again.", failed: true },
      ctx,
    );
    return dispatched;
  }
  return message;
}
