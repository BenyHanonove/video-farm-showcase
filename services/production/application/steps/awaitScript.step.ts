// Shared invoker port and request context
import type { Invoker, RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 4b: the build ends here until the owner approves the script, which starts a new execution at the assets
export async function stepAwaitScript(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  return invoker.call<{ ok: boolean }>("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "awaiting_script_approval",
    // The status itself is listed because a retried Lambda call may find its own write
    from: ["preparing", "awaiting_script_approval"],
    ...(input.attempt !== undefined ? { expectedAttempt: input.attempt } : {}),
  }, ctx);
}
