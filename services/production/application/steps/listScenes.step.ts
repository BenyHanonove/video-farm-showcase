// Shared invoker port and response helpers
import type { Invoker, RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 5a: list the planned scene numbers and how many may run at once for the workflow Map state
export async function stepListScenes(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  return invoker.call<{ scenes: Array<{ no: number }>; concurrency: number }>("infrastructure", "build.listScenes", input, ctx);
}
