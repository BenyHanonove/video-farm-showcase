// Shared invoker port, EventBridge publisher, and response helpers
import { ok, publishEvent, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 9: mark awaiting_approval and publish video.package.ready
export async function stepMarkReady(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "awaiting_approval",
    from: ["preparing", "rendering", "archiving"],
    ...(input.attempt !== undefined ? { expectedAttempt: input.attempt } : {}),
  }, ctx);
  if (!res.ok) return res;

  await publishEvent(
    invoker,
    "video.package.ready",
    { channelId: input.channelId, videoId: input.videoId },
    ctx,
  );
  return ok(input);
}
