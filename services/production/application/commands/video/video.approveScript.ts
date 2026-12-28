// Shared invoker port and response helpers
import { err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Start shared with the rerender
import { startAssets } from "@vf/production/application/commands/video/video.startAssets";

// Approve a waiting script: a new execution continues at the paid assets
export async function approveScriptCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: true }>> {
  const found = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!found.ok) return found;
  if (found.data.status !== "awaiting_script_approval") {
    return err("Conflict", `No script is waiting for approval (status is "${found.data.status}")`);
  }
  return startAssets(invoker, found.data, { timestamp: input.timestamp }, ctx);
}
