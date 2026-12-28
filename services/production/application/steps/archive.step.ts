// Shared invoker port and response helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Internal constants and build input type
import { MAX_ARCHIVE_STEP_ROUNDS } from "@vf/production/application/consts/production.consts";
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 10: copy the finished video to Drive; the workflow repeats the step while pending and ignores its failure
export async function stepArchive(invoker: Invoker, input: BuildInput & { archive?: { round?: number } }, ctx: RequestContext) {
  const res = await invoker.call<{ pending: boolean }>(
    "infrastructure",
    "drive.archiveVideo",
    { channelId: input.channelId, videoId: input.videoId },
    ctx,
  );
  if (!res.ok) return res;
  // The previous round comes back in the workflow state
  const round = (input.archive?.round ?? 0) + 1;
  if (res.data.pending && round >= MAX_ARCHIVE_STEP_ROUNDS) return err("Upstream", "Drive archive did not finish in time");
  return ok({ pending: res.data.pending, round });
}
