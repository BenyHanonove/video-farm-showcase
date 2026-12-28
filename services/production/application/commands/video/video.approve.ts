// Shared invoker port, EventBridge publisher, and response helpers
import { err, ok, publishEvent, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Approve an awaiting_approval video whose rendered file is verified, then publish video.approved
export async function approveVideoCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!existing.ok) return existing;
  const video = existing.data;

  // An approved video whose event failed earlier is republished (idempotent retry of the publish)
  if (video.status === "approved") {
    const republished = await publishEvent(
      invoker,
      "video.approved",
      { channelId: video.channelId, videoId: video.id, ownerId: ctx.ownerId },
      ctx,
    );
    if (!republished.ok) return err("Upstream", "Failed to publish video.approved");
    return ok(video);
  }
  if (video.status !== "awaiting_approval") {
    return err("Conflict", `Video must be awaiting_approval to approve (status is "${video.status}")`);
  }

  if (video.needsRender) return err("Conflict", "The script changed after the last render; render it again or undo the change");

  // A video that was never really rendered can never be approved
  const verified = await invoker.call("infrastructure", "build.verifyRender", {
    channelId: video.channelId,
    videoId: video.id,
  }, ctx);
  if (!verified.ok) return verified;

  const approved = await invoker.call<VideoDto>("infrastructure", "videoRepo.approve", input, ctx);
  if (!approved.ok) return approved;

  const published = await publishEvent(
    invoker,
    "video.approved",
    { channelId: approved.data.channelId, videoId: approved.data.id, ownerId: ctx.ownerId },
    ctx,
  );
  if (!published.ok) return err("Upstream", "Failed to publish video.approved");
  return approved;
}
