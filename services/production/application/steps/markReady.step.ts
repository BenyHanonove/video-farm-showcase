// Shared invoker port, EventBridge publisher, and response helpers
import { ok, publishEvent, type Invoker, type RequestContext } from "@vf/shared";

// Domain key builder
import { finalVideoKey } from "@vf/production/domain/keys.domain";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 9: verify the rendered file, record it, mark awaiting_approval and publish video.package.ready
export async function stepMarkReady(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const verified = await invoker.call("infrastructure", "build.verifyRender", {
    channelId: input.channelId,
    videoId: input.videoId,
  }, ctx);
  if (!verified.ok) return verified;

  const recorded = await invoker.call("infrastructure", "videoRepo.setPackageVideo", {
    channelId: input.channelId,
    id: input.videoId,
    videoKey: finalVideoKey(input.channelId, input.videoId),
  }, ctx);
  if (!recorded.ok) return recorded;

  const res = await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "awaiting_approval",
    from: ["queued", "preparing", "rendering", "archiving"],
    ...(input.attempt !== undefined ? { expectedAttempt: input.attempt } : {}),
  }, ctx);
  if (!res.ok) return res;

  const published = await publishEvent(
    invoker,
    "video.package.ready",
    { channelId: input.channelId, videoId: input.videoId },
    ctx,
  );
  if (!published.ok) return published;
  return ok(input);
}
