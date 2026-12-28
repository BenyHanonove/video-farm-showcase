// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types and script revision
import { scriptRevision, type VideoDto } from "@vf/production/domain/video.domain";

// Channel check shared with retry
import { requireActiveChannel } from "@vf/production/application/commands/video/video.requireActiveChannel";

// Approve a waiting script: a new execution continues at the paid assets
export async function approveScriptCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: true }>> {
  const found = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!found.ok) return found;
  const video = found.data;
  if (video.status !== "awaiting_script_approval") {
    return err("Conflict", `No script is waiting for approval (status is "${video.status}")`);
  }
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

  // Conditional on the status, timestamp and attempt, so two clicks start one execution
  const attempt = (video.attempt ?? 1) + 1;
  const prepared = await invoker.call("infrastructure", "videoRepo.setPreparingForRetry", {
    channelId: video.channelId,
    id: video.id,
    attempt,
    expectedAttempt: video.attempt ?? 1,
    expectedTimestamp: input.timestamp,
    approvedRevision: scriptRevision(video.reviewComments),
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
  // Nothing was started, so the script waits again
  await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: video.channelId,
    id: video.id,
    status: "awaiting_script_approval",
    from: ["preparing"],
    expectedAttempt: attempt,
  }, ctx);
  return started;
}
