// Shared invoker port, chat rules and response helpers
import {
  chatReply,
  err,
  ok,
  type ChatMessageDto,
  type ChatThreadDto,
  type ChatTurn,
  type Invoker,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Domain types and chat rules
import type { ScriptDto, VideoChatTarget } from "@vf/production/domain/production.contract";
import type { VideoDto } from "@vf/production/domain/video.domain";
import { chatFieldList, videoChatFields, videoChatState } from "@vf/production/domain/videoChat.domain";

// What the model is told the chat is about
const SUBJECTS: Record<VideoChatTarget, string> = { script: "video script", thumbnail: "video thumbnail", video: "video" };

// Background job: answer one owner message; a change is only proposed, never made
export async function runChatVideoJob(
  invoker: Invoker,
  input: { id: string; channelId: string; turnId: string; target: VideoChatTarget },
  ctx: RequestContext,
): Promise<LayerResponse<{ answered: boolean }>> {
  const { id, channelId, turnId, target } = input;
  const turn = { id, channelId, turnId };
  // Conflict: another run has this turn, or it expired, so nothing may be paid
  const claimed = await invoker.call("infrastructure", "videoChat.claim", turn, ctx);
  if (!claimed.ok) return claimed.error.type === "Conflict" ? ok({ answered: false }) : claimed;
  const fail = async (res: LayerResponse<never>) => {
    const text = !res.ok && res.error.type === "Policy"
      ? "I cannot answer: this video has reached its cost cap."
      : "I could not answer this time. Please send your message again.";
    await invoker.call("infrastructure", "videoChat.reply", { ...turn, target, text, failed: true }, ctx);
    return res;
  };

  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id }, ctx);
  if (!video.ok) return fail(video);
  const thread = await invoker.call<ChatThreadDto>("infrastructure", "videoChat.get", { id }, ctx);
  if (!thread.ok) return fail(thread);
  if (thread.data.items.at(-1)?.id !== turnId) return fail(err("Upstream", "The message to answer was not found"));
  // The script files expire; the rest of a finished video can still be discussed
  const script = await invoker.call<ScriptDto>("infrastructure", "script.get", { id }, ctx);
  const expired = !script.ok && (script.error.type === "Conflict" || script.error.type === "NotFound");
  if (!script.ok && !expired) return fail(script);

  // The old values are taken from what the model saw, so a later edit blocks the apply
  const seen = script.ok ? script.data : null;
  const fields = videoChatFields(video.data, seen, target);
  const answer = await invoker.call<ChatTurn>("infrastructure", "build.answerChat", {
    channelId,
    videoId: id,
    turnId,
    subject: SUBJECTS[target],
    state: videoChatState(video.data, seen, target),
    fields: chatFieldList(fields),
    messages: thread.data.items,
  }, ctx);
  if (!answer.ok) return fail(answer);

  const saved = await invoker.call<ChatMessageDto>("infrastructure", "videoChat.reply", { ...turn, target, ...chatReply(answer.data, fields) }, ctx);
  if (!saved.ok) return saved.error.type === "Conflict" ? ok({ answered: false }) : saved;
  return ok({ answered: true });
}
