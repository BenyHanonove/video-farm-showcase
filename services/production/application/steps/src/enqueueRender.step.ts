// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 8a: create queued RenderJob item before Step Functions sends SQS waitForTaskToken message
export async function stepEnqueueRender(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call<{ jobId: string; manifestKey: string }>(
    "infrastructure",
    "build.enqueueRender",
    input,
    ctx,
  );
  if (!res.ok) return res;
  return ok(res.data);
}
