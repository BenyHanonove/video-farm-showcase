// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 3: script generation + domain validation
export async function stepScript(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call<{ hook: string; body: string; bannedTopics: string[] }>("infrastructure", "build.script", input, ctx);
  if (!res.ok) return res;
  await invoker.call("domain", "video.validateScript", {
    hook: res.data.hook,
    body: res.data.body,
    bannedTopics: res.data.bannedTopics,
    minWords: 10,
    maxWords: 5000,
  }, ctx);
  return ok(input);
}
