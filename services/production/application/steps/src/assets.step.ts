// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 5: generate scene images and narration audio
export async function stepAssets(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call("infrastructure", "build.generateAssets", input, ctx);
  if (!res.ok) return res;
  return ok(input);
}
