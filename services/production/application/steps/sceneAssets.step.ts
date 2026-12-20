// Shared invoker port and response helpers
import type { Invoker, RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 5b: generate one scene's image and narration (runs once per Map item)
export async function stepSceneAssets(invoker: Invoker, input: BuildInput & { no: number }, ctx: RequestContext) {
  return invoker.call<{ no: number }>("infrastructure", "build.sceneAssets", input, ctx);
}
