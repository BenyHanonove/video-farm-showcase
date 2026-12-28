// Shared invoker port, validation helper, and response helpers
import { dispatchAsyncJob, err, ok, requireNonEmpty, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Channel check shared with retry
import { requireActiveChannel } from "@vf/production/application/commands/video/video.requireActiveChannel";

// The comment already outdated the waiting script, so a rewrite that did not start is left to a retry
async function failRewrite(invoker: Invoker, video: VideoDto, attempt: number, message: string, ctx: RequestContext): Promise<void> {
  await invoker.call("infrastructure", "videoRepo.markFailed", { channelId: video.channelId, id: video.id, step: "script", message, attempt }, ctx);
}

// Request changes (metadata/thumbnail revise in an async job; rebuild restarts the workflow)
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
  let scriptStage = false;
  // A rebuild is paid work, refused before the comment is recorded
  if (input.scope === "rebuild") {
    const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
    if (!video.ok) return video;
    const active = await requireActiveChannel(invoker, video.data.channelId, ctx);
    if (!active.ok) return active;
    scriptStage = video.data.status === "awaiting_script_approval";
  }
  const updated = await invoker.call<VideoDto>("infrastructure", "videoRepo.addComment", input, ctx);
  if (!updated.ok) return updated;

  if (input.scope === "rebuild") {
    const nextAttempt = (updated.data.attempt ?? 1) + 1;
    // The research a rewrite reads expires with the other work files; without it the build starts over
    const research = await invoker.call<{ present: boolean }>("infrastructure", "build.checkArtifacts", {
      channelId: updated.data.channelId,
      videoId: updated.data.id,
      step: "script",
    }, ctx);
    const startOver = research.ok && !research.data.present;
    // The new attempt is written first, so its execution never runs under a status the render worker refuses
    const prepared = await invoker.call("infrastructure", "videoRepo.setPreparingForRetry", {
      channelId: updated.data.channelId,
      id: updated.data.id,
      attempt: nextAttempt,
      expectedAttempt: updated.data.attempt ?? 1,
      beforeAssets: true,
    }, ctx);
    if (!prepared.ok) {
      if (scriptStage) await failRewrite(invoker, updated.data, updated.data.attempt ?? 1, prepared.error.message, ctx);
      return prepared;
    }

    const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
      channelId: updated.data.channelId,
      videoId: updated.data.id,
      pitchId: updated.data.pitchId,
      ownerId: ctx.ownerId,
      attempt: nextAttempt,
      ...(startOver ? {} : { resumeFrom: "script" }),
      ...(updated.data.visuals ? { visuals: updated.data.visuals } : {}),
    }, ctx);
    if (!started.ok && scriptStage) {
      await failRewrite(invoker, updated.data, nextAttempt, started.error.message, ctx);
      return started;
    }
    if (!started.ok) {
      // Nothing was rebuilt, so the finished video goes back to review
      await invoker.call("infrastructure", "videoRepo.updateStatus", {
        channelId: updated.data.channelId,
        id: updated.data.id,
        status: "awaiting_approval",
        from: ["preparing"],
        expectedAttempt: nextAttempt,
      }, ctx);
      return started;
    }
    return updated;
  }

  // Metadata and thumbnail revisions run asynchronously so the request never waits on the model
  const dispatched = await dispatchAsyncJob(
    invoker,
    "production.job.reviseMetadata",
    { channelId: updated.data.channelId, videoId: updated.data.id, scope: input.scope },
    ctx,
  );
  if (!dispatched.ok) {
    await invoker.call("infrastructure", "videoRepo.updateStatus", {
      channelId: updated.data.channelId,
      id: updated.data.id,
      status: "awaiting_approval",
      from: ["changes_requested"],
    }, ctx);
    return dispatched;
  }
  return ok(updated.data);
}
