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
  const approval = await invoker.call<{ required: boolean }>("infrastructure", "build.scriptApproval", {}, ctx);
  if (!approval.ok) return approval;
  return ok({ pending: false, stop: approval.data.required });
}
