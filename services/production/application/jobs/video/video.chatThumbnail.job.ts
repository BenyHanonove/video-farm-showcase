// Shared invoker port and response types
import { newId, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Background job: draw the thumbnail an applied proposal asks for, then put the video back in review
export async function runChatThumbnailJob(
  invoker: Invoker,
  input: { channelId: string; videoId: string; messageId: string; note: string; runId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ drawn: boolean }>> {
  const { channelId, videoId, messageId, note, runId } = input;
  const claimed = await invoker.call("infrastructure", "videoRepo.claimThumbnail", { channelId, id: videoId, runId }, ctx);
  if (!claimed.ok) {
    if (claimed.error.type !== "Conflict") return claimed;
    // Already claimed, late or replaced: nothing may be paid. The first job may still be drawing, so only an old run is put back
    const expired = await invoker.call("infrastructure", "videoChat.expireThumbnail", { channelId, id: videoId }, ctx);
    return expired.ok || expired.error.type === "Conflict" ? ok({ drawn: false }) : expired;
  }

  const drawn = await invoker.call("infrastructure", "build.chatThumbnail", { channelId, videoId, note, runId }, ctx);
  if (drawn.ok) {
    await invoker.call("infrastructure", "videoChat.mark", { id: videoId, messageId, mark: "appliedAt" }, ctx);
  } else {
    const text = drawn.error.type === "Policy"
      ? "I cannot make a new thumbnail: this video has reached its cost cap."
      : "I could not make the new thumbnail. Nothing changed; please apply the change again.";
    await invoker.call("infrastructure", "videoChat.add", { videoId, id: newId(), role: "ai", target: "thumbnail", text, failed: true }, ctx);
  }
  // If this fails, the reconciler puts the video back once the run is old
  const restored = await invoker.call("infrastructure", "videoRepo.finishThumbnail", { channelId, id: videoId, runId }, ctx);
  // A failure is already in the chat; the owner decides whether to try again
  return restored.ok ? ok({ drawn: drawn.ok }) : restored;
}
