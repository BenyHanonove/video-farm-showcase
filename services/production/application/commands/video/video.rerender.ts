// Shared invoker port and response helpers
import { err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Start shared with the script approval
import { startAssets } from "@vf/production/application/commands/video/video.startAssets";

// Render a finished video again after its script changed: only changed scenes get new assets, and the package stays
export async function rerenderVideoCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: true }>> {
  const found = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!found.ok) return found;
  const { status, needsRender } = found.data;
  if (status !== "awaiting_approval") return err("Conflict", `Only a video in review can be rendered again (status is "${status}")`);
  if (!needsRender) return err("Conflict", "Nothing changed since the last render");
  return startAssets(invoker, found.data, { timestamp: input.timestamp, rerender: true }, ctx);
}
