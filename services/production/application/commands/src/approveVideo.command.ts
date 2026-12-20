// Shared invoker port, EventBridge publisher, and response helpers
import { err, publishEvent, type Invoker, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Internal constants
import { STUB_MARKER } from "@vf/production/application/consts/production.consts";

function containsStubMarker(video: VideoDto & { renderArtifact?: JsonValue; manifest?: JsonValue }): boolean {
  const candidates = [
    video.manifestKey,
    video.package?.videoKey,
    video.package?.videoUrl,
    video.renderArtifact,
    video.manifest,
    video.steps?.render,
  ];
  return candidates.some((candidate) => candidate !== undefined && JSON.stringify(candidate).includes(STUB_MARKER));
}

// Approve an awaiting_approval video and publish video.approved
export async function approveVideoCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!existing.ok) return existing;
  if (containsStubMarker(existing.data)) {
    return err("Conflict", "video contains stub render output");
  }

  const approved = await invoker.call<VideoDto>("infrastructure", "videoRepo.approve", input, ctx);
  if (!approved.ok) return approved;

  await publishEvent(
    invoker,
    "video.approved",
    { channelId: approved.data.channelId, videoId: approved.data.id, ownerId: ctx.ownerId },
    ctx,
  );
  return approved;
}
