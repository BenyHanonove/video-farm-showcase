// Shared invoker port, validation helper, and response helpers
import { err, requireNonEmpty, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Request changes (metadata/thumbnail revise inline; rebuild restarts workflow)
export async function requestChangesCommand(
  invoker: Invoker,
  input: { id: string; text: string; scope: "metadata" | "thumbnail" | "rebuild"; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const missing = requireNonEmpty(input.text, "Change request text is required");
  if (missing) return missing;

  if (!["metadata", "thumbnail", "rebuild"].includes(input.scope)) {
    return err("Validation", "scope must be metadata, thumbnail, or rebuild");
  }
  const updated = await invoker.call<VideoDto>("infrastructure", "videoRepo.addComment", input, ctx);
  if (!updated.ok) return updated;

  if (input.scope === "rebuild") {
    const nextAttempt = (updated.data.attempt ?? 1) + 1;
    const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
      channelId: updated.data.channelId,
      videoId: updated.data.id,
      pitchId: updated.data.pitchId,
      ownerId: ctx.ownerId,
      attempt: nextAttempt,
      resumeFrom: "script",
    }, ctx);
    if (!started.ok) return started;

    const queued = await invoker.call("infrastructure", "videoRepo.setQueuedForRetry", {
      channelId: updated.data.channelId,
      id: updated.data.id,
      executionArn: started.data.executionArn,
      attempt: nextAttempt,
      expectedAttempt: updated.data.attempt ?? 1,
    }, ctx);
    if (!queued.ok) return queued;
    return updated;
  }

  await invoker.call("infrastructure", "build.finalize", {
    channelId: updated.data.channelId,
    videoId: updated.data.id,
  }, ctx);
  await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: updated.data.channelId,
    id: updated.data.id,
    status: "awaiting_approval",
  }, ctx);
  return invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: updated.data.id }, ctx);
}
