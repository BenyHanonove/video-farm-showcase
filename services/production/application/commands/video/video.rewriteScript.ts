// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// A rewrite is a rebuild request made before the video exists
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";

// Have a waiting script written again with the owner's comment
export async function rewriteScriptCommand(
  invoker: Invoker,
  input: { id: string; comment: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: true }>> {
  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!video.ok) return video;
  if (video.data.status !== "awaiting_script_approval") {
    return err("Conflict", `No script is waiting for approval (status is "${video.data.status}")`);
  }
  const changed = await requestChangesCommand(
    invoker,
    { id: input.id, text: input.comment, scope: "rebuild", timestamp: input.timestamp },
    ctx,
  );
  return changed.ok ? ok({ started: true }) : changed;
}
