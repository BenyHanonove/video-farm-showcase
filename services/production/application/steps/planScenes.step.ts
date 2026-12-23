// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Domain types
import type { RawScene } from "@vf/production/domain/video.domain";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 4: plan scenes + domain prompt assembly
export async function stepPlanScenes(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const raw = await invoker.call<{ rawScenes: RawScene[]; basePrompt: string; motifSnippets: string[]; negativePrompt: string }>(
    "infrastructure",
    "build.planScenesDraft",
    input,
    ctx,
  );
  if (!raw.ok) return raw;
  const planned = await invoker.call<RawScene[]>("domain", "video.planScenes", { ...raw.data, visuals: input.visuals ?? "images" }, ctx);
  if (!planned.ok) return planned;
  const saved = await invoker.call("infrastructure", "build.saveScenes", { ...input, scenes: planned.data }, ctx);
  if (!saved.ok) return saved;
  return ok(input);
}
