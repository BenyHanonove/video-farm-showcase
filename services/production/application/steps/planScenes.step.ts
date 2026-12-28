// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Domain types
import type { RawScene } from "@vf/production/domain/video.domain";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 4: describe the next chapter's pictures, then assemble the scenes; the workflow repeats the step while pending
// and ends the build for the owner's approval on stop
export async function stepPlanScenes(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const raw = await invoker.call<
    | { pending: true }
    | { pending: false; rawScenes: RawScene[]; basePrompt: string; negativePrompt: string; maxSecondsPerImage?: number; kept?: true }
  >(
    "infrastructure",
    "build.planScenesDraft",
    input,
    ctx,
  );
  if (!raw.ok) return raw;
  if (raw.data.pending) return ok({ pending: true, stop: false });
  if (!raw.data.kept) {
    const planned = await invoker.call<RawScene[]>("domain", "video.planScenes", { ...raw.data, visuals: input.visuals ?? "images" }, ctx);
    if (!planned.ok) return planned;
    const saved = await invoker.call("infrastructure", "build.saveScenes", { ...input, scenes: planned.data }, ctx);
    if (!saved.ok) return saved;
  }
  const { channelId, videoId, attempt } = input;
  const approval = await invoker.call<{ required: boolean; revision: number }>("infrastructure", "build.scriptApproval", { channelId, videoId }, ctx);
  if (!approval.ok) return approval;
  if (!approval.data.required) {
    // Remembered, so turning approval on later does not stop a retry of this script
    const recorded = await invoker.call("infrastructure", "videoRepo.approveScriptRevision", {
      channelId,
      id: videoId,
      revision: approval.data.revision,
      ...(attempt !== undefined ? { expectedAttempt: attempt } : {}),
    }, ctx);
    if (!recorded.ok) return recorded;
  }
  return ok({ pending: false, stop: approval.data.required });
}
