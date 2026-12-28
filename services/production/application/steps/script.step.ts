// Shared invoker port and response helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 3: write the next part of the script, then validate the whole of it; the workflow repeats the step while pending
export async function stepScript(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call<
    | { pending: true }
    | { pending: false; hook: string; body: string; bannedTopics: string[]; minWords?: number; maxWords?: number; edited?: true }
  >(
    "infrastructure",
    "build.script",
    input,
    ctx,
  );
  if (!res.ok) return res;
  if (res.data.pending) return ok({ pending: true });
  if (res.data.edited) return ok({ pending: false });
  const checked = await invoker.call<{ valid: boolean; errors: string[] }>("domain", "video.validateScript", {
    hook: res.data.hook,
    body: res.data.body,
    bannedTopics: res.data.bannedTopics,
    minWords: res.data.minWords ?? 10,
    maxWords: res.data.maxWords ?? 5000,
  }, ctx);
  if (!checked.ok) return checked;
  // The validation result is a gate: an invalid script stops the build so MarkFailed records why
  if (!checked.data.valid) return err("Validation", checked.data.errors.join(" "));
  return ok({ pending: false });
}
