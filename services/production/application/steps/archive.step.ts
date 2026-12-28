// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 10: copy the finished video to Drive; the workflow repeats the step while pending and ignores its failure
export async function stepArchive(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call<{ pending: boolean }>(
    "infrastructure",
    "drive.archiveVideo",
    { channelId: input.channelId, videoId: input.videoId },
    ctx,
  );
  if (!res.ok) return res;
  return ok({ pending: res.data.pending });
}
