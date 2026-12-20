// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Internal constants
import { RESUMABLE_STEPS } from "@vf/production/application/consts/production.consts";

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

  const nextAttempt = (video.data.attempt ?? 1) + 1;
  const requested = input.resumeFrom && RESUMABLE_STEPS.has(input.resumeFrom) ? input.resumeFrom : undefined;
  const failedStep = video.data.failure?.step;
  const resumeFrom = requested ?? (failedStep && RESUMABLE_STEPS.has(failedStep) ? failedStep : undefined);
  const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
    channelId: video.data.channelId,
    videoId: video.data.id,
    pitchId: video.data.pitchId,
    ownerId: ctx.ownerId,
    attempt: nextAttempt,
    ...(resumeFrom ? { resumeFrom } : {}),
  }, ctx);
  if (!started.ok) return started;

  // Fenced by the old attempt: a losing concurrent retry gets Conflict (its duplicate execution name is harmless)
  const queued = await invoker.call("infrastructure", "videoRepo.setQueuedForRetry", {
    channelId: video.data.channelId,
    id: video.data.id,
    executionArn: started.data.executionArn,
    attempt: nextAttempt,
    expectedAttempt: video.data.attempt ?? 1,
  }, ctx);
  if (!queued.ok) return queued;

  return ok({ restarted: true });
}
