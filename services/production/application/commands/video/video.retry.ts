// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Internal constants and channel check
import { requireActiveChannel } from "@vf/production/application/commands/video/video.requireActiveChannel";
import { RESUMABLE_STEPS } from "@vf/production/application/consts/production.consts";

// Resumable steps in pipeline order
const STEP_ORDER = ["research", "script", "planScenes", "assets", "finalize", "manifest", "render"] as const;

// The wanted step when its artifacts exist, otherwise the nearest earlier step whose artifacts exist (undefined = start over)
async function nearestResumableStep(
  invoker: Invoker,
  channelId: string,
  videoId: string,
  wanted: string,
  ctx: RequestContext,
): Promise<string | undefined> {
  const start = STEP_ORDER.indexOf(wanted as (typeof STEP_ORDER)[number]);
  for (let i = start; i >= 0; i -= 1) {
    const step = STEP_ORDER[i];
    if (!step) continue;
    const check = await invoker.call<{ present: boolean }>("infrastructure", "build.checkArtifacts", { channelId, videoId, step }, ctx);
    if (check.ok && check.data.present) return step === "research" ? undefined : step;
  }
  return undefined;
}

// Retry a failed video build from its requested/failed step when resumable, otherwise from LoadContext
export async function retryVideoCommand(
  invoker: Invoker,
  input: { id: string; resumeFrom?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ restarted: boolean }>> {
  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!video.ok) return video;
  if (video.data.status !== "failed") {
    return err("Conflict", `Only failed videos can be retried (status is "${video.data.status}")`);
  }

  const active = await requireActiveChannel(invoker, video.data.channelId, ctx);
  if (!active.ok) return active;

  const nextAttempt = (video.data.attempt ?? 1) + 1;
  const requested = input.resumeFrom && RESUMABLE_STEPS.has(input.resumeFrom) ? input.resumeFrom : undefined;
  // The reconciler names no step (e.g. workflow timeout): try the paid scene assets, falling back if absent
  // and a render that failed its check is rendered again
  const recorded = video.data.failure?.step;
  const failedStep = recorded === "reconciler" ? "assets" : recorded === "markReady" ? "render" : recorded;
  let wanted = requested ?? (failedStep && RESUMABLE_STEPS.has(failedStep) ? failedStep : undefined);
  // Paid assets need an approved script; the scene plan stops for the approval again
  if (STEP_ORDER.findIndex((step) => step === wanted) >= STEP_ORDER.indexOf("assets")) {
    const approval = await invoker.call<{ required: boolean; approved: boolean }>("infrastructure", "build.scriptApproval", {
      channelId: video.data.channelId,
      videoId: video.data.id,
    }, ctx);
    if (!approval.ok) return approval;
    if (approval.data.required && !approval.data.approved) wanted = "planScenes";
  }
  const resumeFrom = wanted ? await nearestResumableStep(invoker, video.data.channelId, video.data.id, wanted, ctx) : undefined;

  // The new attempt is written first, so its execution never runs under a status the render worker refuses.
  // Fenced by the old attempt: a losing concurrent retry gets Conflict and starts nothing.
  const prepared = await invoker.call("infrastructure", "videoRepo.setPreparingForRetry", {
    channelId: video.data.channelId,
    id: video.data.id,
    attempt: nextAttempt,
    expectedAttempt: video.data.attempt ?? 1,
    ...(STEP_ORDER.findIndex((step) => step === resumeFrom) < STEP_ORDER.indexOf("assets") ? { beforeAssets: true } : {}),
  }, ctx);
  if (!prepared.ok) return prepared;

  const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
    channelId: video.data.channelId,
    videoId: video.data.id,
    pitchId: video.data.pitchId,
    ownerId: ctx.ownerId,
    attempt: nextAttempt,
    ...(video.data.visuals ? { visuals: video.data.visuals } : {}),
    ...(resumeFrom ? { resumeFrom } : {}),
  }, ctx);
  if (!started.ok) {
    // Failed again at the same step, so the next retry still resumes from it
    await invoker.call("infrastructure", "videoRepo.markFailed", {
      channelId: video.data.channelId,
      id: video.data.id,
      step: video.data.failure?.step ?? "start",
      message: started.error.message,
      attempt: nextAttempt,
    }, ctx);
    return started;
  }
  return ok({ restarted: true });
}
