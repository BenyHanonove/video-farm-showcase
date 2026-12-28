// Shared invoker port and response helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 1: validate channel is active and bible approved
export async function stepLoadContext(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const ch = await invoker.call<{ status: string; bibleStatus: string }>("infrastructure", "build.loadContext", input, ctx);
  if (!ch.ok) return ch;
  if (ch.data.status !== "active" || ch.data.bibleStatus !== "approved") {
    return err("Policy", "Channel must be active with an approved bible");
  }
  // Only the execution owning the current attempt may start preparing; a stale one fails here
  const moved = await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "preparing",
    // A retry is already preparing when its execution starts
    from: ["queued", "preparing"],
    ...(input.attempt !== undefined ? { expectedAttempt: input.attempt } : {}),
  }, ctx);
  if (!moved.ok) return moved;
  return ok(input);
}
