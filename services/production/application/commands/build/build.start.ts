// Shared invoker port and response helpers
import { ok, type Invoker, type LayerResponse, type RequestContext, type Visuals } from "@vf/shared";

// Idempotently create a queued Video item and start the build state machine once
export async function startBuildCommand(
  invoker: Invoker,
  input: { channelId: string; pitchId: string; visuals?: Visuals },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: boolean; videoId: string }>> {
  // Only an approved pitch may start a build
  const approved = await invoker.call("infrastructure", "pitchRead.verifyApproved", input, ctx);
  if (!approved.ok) return approved;

  const created = await invoker.call<{ created: boolean; attempt?: number; visuals?: Visuals }>("infrastructure", "videoRepo.createQueued", input, ctx);
  if (!created.ok) return created;
  if (!created.data.created) return ok({ started: false, videoId: input.pitchId });

  const attempt = created.data.attempt ?? 1;
  const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
    channelId: input.channelId,
    videoId: input.pitchId,
    pitchId: input.pitchId,
    ownerId: ctx.ownerId,
    attempt,
    ...(created.data.visuals ? { visuals: created.data.visuals } : {}),
  }, ctx);
  if (!started.ok) {
    await invoker.call("infrastructure", "videoRepo.markQueuedFailed", {
      channelId: input.channelId,
      id: input.pitchId,
      reason: started.error.message,
    }, ctx);
    return started;
  }

  await invoker.call("infrastructure", "videoRepo.setExecutionArn", {
    channelId: input.channelId,
    id: input.pitchId,
    executionArn: started.data.executionArn,
    attempt,
  }, ctx);

  return ok({ started: true, videoId: input.pitchId });
}
