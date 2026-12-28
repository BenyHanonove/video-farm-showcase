// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types and script revision
import { scriptRevision, type VideoDto } from "@vf/production/domain/video.domain";

// Channel check shared with retry
import { requireActiveChannel } from "@vf/production/application/commands/video/video.requireActiveChannel";

// Continue a video at the paid assets on the owner's word, which approves its script as it is now
export async function startAssets(
  invoker: Invoker,
  video: VideoDto,
  input: { timestamp: number; rerender?: true },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: true }>> {
  const active = await requireActiveChannel(invoker, video.channelId, ctx);
  if (!active.ok) return active;
  const files = await invoker.call<{ present: boolean }>("infrastructure", "build.checkArtifacts", {
    channelId: video.channelId,
    videoId: video.id,
    step: "assets",
  }, ctx);
  if (!files.ok) return files;
  if (!files.data.present) {
    return err("Conflict", "The script files have expired or do not match; save the script again or ask for a rewrite");
  }

  // A rerender over the cap would fail, so the finished video stays in review
  if (input.rerender) {
    const cap = await invoker.call("infrastructure", "build.checkCap", { channelId: video.channelId, videoId: video.id }, ctx);
    if (!cap.ok) return cap;
  }

  // Conditional on the status, timestamp and attempt, so two clicks start one execution
  const attempt = (video.attempt ?? 1) + 1;
  const prepared = await invoker.call("infrastructure", "videoRepo.setPreparingForRetry", {
    channelId: video.channelId,
    id: video.id,
    attempt,
    expectedAttempt: video.attempt ?? 1,
    expectedTimestamp: input.timestamp,
    approvedRevision: scriptRevision(video.reviewComments),
    ...(input.rerender ? { rerender: true } : {}),
  }, ctx);
  if (!prepared.ok) return prepared;
  const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
    channelId: video.channelId,
    videoId: video.id,
    pitchId: video.pitchId,
    ownerId: ctx.ownerId,
    attempt,
    ...(video.visuals ? { visuals: video.visuals } : {}),
    resumeFrom: "assets",
  }, ctx);
  if (started.ok) return ok({ started: true });
  // Nothing was started, so the video waits again where it was
  await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: video.channelId,
    id: video.id,
    status: video.status,
    from: ["preparing"],
    expectedAttempt: attempt,
  }, ctx);
  return started;
}
