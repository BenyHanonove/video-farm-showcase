// Shared invoker port, job dispatcher, chat types and response helpers
import {
  dispatchAsyncJob,
  err,
  newId,
  type ChatMessageDto,
  type Invoker,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Domain rules and the channel check
import type { VideoChatRequest } from "@vf/production/domain/production.contract";
import type { VideoDto } from "@vf/production/domain/video.domain";
import { canChatAboutVideo } from "@vf/production/domain/videoChat.domain";
import { requireActiveChannel } from "@vf/production/application/commands/video/video.requireActiveChannel";

// Store the owner's message and start the job that answers it; the video's cost cap limits the number of turns
export async function sendVideoChatCommand(
  invoker: Invoker,
  input: VideoChatRequest & { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChatMessageDto>> {
  const { id, target, text } = input;
  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id }, ctx);
  if (!video.ok) return video;
  const { channelId, status } = video.data;
  if (!canChatAboutVideo(video.data, target)) {
    return err("Conflict", `The ${target} cannot be discussed now (status is "${status}")`);
  }
  // A script chat without its files has nothing to talk about
  if (target === "script") {
    const script = await invoker.call("infrastructure", "script.get", { id }, ctx);
    if (!script.ok) return script;
  }
  const active = await requireActiveChannel(invoker, channelId, ctx);
  if (!active.ok) return active;

  // The message id names the turn; only one turn runs per video
  const turn = { id, channelId, turnId: newId() };
  const started = await invoker.call("infrastructure", "videoChat.start", turn, ctx);
  if (!started.ok) return started;
  const message = await invoker.call<ChatMessageDto>(
    "infrastructure",
    "videoChat.add",
    { videoId: id, id: turn.turnId, role: "owner", target, text },
    ctx,
  );
  if (!message.ok) {
    await invoker.call("infrastructure", "videoChat.end", turn, ctx);
    return message;
  }

  const dispatched = await dispatchAsyncJob(invoker, "production.job.chat", { ...turn, target }, ctx);
  if (!dispatched.ok) {
    // The message is already in the thread, so the thread also says that it got no answer
    await invoker.call(
      "infrastructure",
      "videoChat.reply",
      { ...turn, target, text: "I could not start answering. Please send your message again.", failed: true },
      ctx,
    );
    return dispatched;
  }
  return message;
}
