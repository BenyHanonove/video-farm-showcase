// Shared invoker port and response types
import { newId, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Background job: draw the thumbnail an applied proposal asks for, then put the video back in review
export async function runChatThumbnailJob(
  invoker: Invoker,
  input: { channelId: string; videoId: string; messageId: string; note: string; runId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ drawn: boolean }>> {
  const { channelId, videoId, messageId, note, runId } = input;
  // Conflict: this run was already taken or replaced, so nothing may be paid
  const claimed = await invoker.call("infrastructure", "videoRepo.claimThumbnail", { channelId, id: videoId, runId }, ctx);
  if (!claimed.ok) return claimed.error.type === "Conflict" ? ok({ drawn: false }) : claimed;

  const drawn = await invoker.call("infrastructure", "build.chatThumbnail", { channelId, videoId, note }, ctx);
  if (drawn.ok) {
    await invoker.call("infrastructure", "videoChat.mark", { id: videoId, messageId, mark: "appliedAt" }, ctx);
  } else {
    const text = drawn.error.type === "Policy"
      ? "I cannot make a new thumbnail: this video has reached its cost cap."
      : "I could not make the new thumbnail. Nothing changed; please apply the change again.";
    await invoker.call("infrastructure", "videoChat.add", { videoId, id: newId(), role: "ai", target: "thumbnail", text, failed: true }, ctx);
  }
  const restored = await invoker.call("infrastructure", "videoRepo.updateStatus", { channelId, id: videoId, status: "awaiting_approval", from: ["changes_requested"] }, ctx);
  // A failure is already in the chat; the owner decides whether to try again
  return restored.ok ? ok({ drawn: drawn.ok }) : restored;
}
