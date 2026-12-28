// Shared invoker port, job dispatcher, chat rules and response helpers
import {
  dispatchAsyncJob,
  err,
  newId,
  ok,
  planChatChange,
  type ChatMessageDto,
  type Invoker,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Domain types and the video fields a chat may change
import type { ScriptDto, VideoChatChangeDto, VideoChatTarget } from "@vf/production/domain/production.contract";
import type { VideoDto } from "@vf/production/domain/video.domain";
import {
  canChangeVideo,
  hasSceneValues,
  packageChangesOf,
  sceneEditsOf,
  videoChatFields,
} from "@vf/production/domain/videoChat.domain";

interface ChangeInput {
  id: string;
  messageId: string;
}
type Action = "apply" | "undo";
type ChangeResult = LayerResponse<VideoChatChangeDto>;

// Draw the new thumbnail in a job; the video is busy until it is done, so a second click gets Conflict
async function startThumbnail(invoker: Invoker, video: VideoDto, message: ChatMessageDto, note: string, ctx: RequestContext): Promise<ChangeResult> {
  const { channelId, id } = video;
  const runId = newId();
  const busy = await invoker.call("infrastructure", "videoRepo.startThumbnail", { channelId, id, timestamp: video.timestamp, runId }, ctx);
  if (!busy.ok) return busy;
  const job = { channelId, videoId: id, messageId: message.id, note, runId };
  const dispatched = await dispatchAsyncJob(invoker, "production.job.chatThumbnail", job, ctx);
  if (dispatched.ok) return ok({ message, pending: true });
  await invoker.call("infrastructure", "videoRepo.updateStatus", { channelId, id, status: "awaiting_approval", from: ["changes_requested"] }, ctx);
  return dispatched;
}

// Write a proposal's new or old values, then mark the message; a changed script waits for the owner's rerender
async function changeVideo(invoker: Invoker, input: ChangeInput, action: Action, ctx: RequestContext): Promise<ChangeResult> {
  const { id, messageId } = input;
  const found = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id }, ctx);
  if (!found.ok) return found;
  const video = found.data;
  const { channelId, status } = video;
  if (!canChangeVideo(status)) return err("Conflict", `This video cannot be changed now (status is "${status}")`);
  const message = await invoker.call<ChatMessageDto>("infrastructure", "videoChat.getMessage", { id, messageId }, ctx);
  if (!message.ok) return message;

  const changesScenes = hasSceneValues(message.data.proposal);
  const script = changesScenes ? await invoker.call<ScriptDto>("infrastructure", "script.get", { id }, ctx) : ok(null);
  if (!script.ok) return script;
  const target = message.data.target as VideoChatTarget;
  const values = planChatChange(message.data, action, videoChatFields(video, script.data, target));
  if (!values.ok) return values;

  // Every write is fenced by a timestamp, so a concurrent edit or a double click loses
  let { timestamp } = video;
  if (target === "thumbnail") {
    // Already in place when an earlier try stopped before marking the message
    const inPlace = (video.package?.thumbNote ?? "") === values.data.thumbnailNote;
    if (action === "apply" && !inPlace) return startThumbnail(invoker, video, message.data, values.data.thumbnailNote ?? "", ctx);
    if (!inPlace) {
      const restored = await invoker.call("infrastructure", "videoRepo.restoreThumbnail", { channelId, id, timestamp }, ctx);
      if (!restored.ok) return restored;
    }
  }
  if (script.data) {
    const scenes = sceneEditsOf(values.data, script.data);
    const saved = await invoker.call<ScriptDto>("infrastructure", "script.save", { id, scenes, timestamp, chat: action }, ctx);
    if (!saved.ok) return saved;
    timestamp = saved.data.timestamp;
  }
  const texts = packageChangesOf(values.data);
  if (Object.keys(texts).length > 0) {
    const updated = await invoker.call("infrastructure", "videoRepo.updatePackage", { channelId, id, timestamp, ...texts }, ctx);
    if (!updated.ok) return updated;
  }
  const mark = action === "apply" ? "appliedAt" : "revertedAt";
  const marked = await invoker.call<ChatMessageDto>("infrastructure", "videoChat.mark", { id, messageId, mark }, ctx);
  return marked.ok ? ok({ message: marked.data, pending: false }) : marked;
}

// Apply a proposal from the chat
export async function applyVideoChatCommand(invoker: Invoker, input: ChangeInput, ctx: RequestContext): Promise<ChangeResult> {
  return changeVideo(invoker, input, "apply", ctx);
}

// Put back what an applied proposal replaced
export async function undoVideoChatCommand(invoker: Invoker, input: ChangeInput, ctx: RequestContext): Promise<ChangeResult> {
  return changeVideo(invoker, input, "undo", ctx);
}
