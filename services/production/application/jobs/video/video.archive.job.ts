// Shared invoker port, job dispatch and response helpers
import { dispatchAsyncJob, err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Internal constants
import { ARCHIVE_CALLS_PER_JOB, MAX_ARCHIVE_ROUNDS } from "@vf/production/application/consts/production.consts";

// Archive a video on request; what does not fit in one Lambda run continues in a new job
export async function runArchiveVideoJob(
  invoker: Invoker,
  input: { channelId: string; videoId: string; round?: number },
  ctx: RequestContext,
): Promise<LayerResponse<{ pending: boolean }>> {
  const video = { channelId: input.channelId, videoId: input.videoId };
  for (let i = 0; i < ARCHIVE_CALLS_PER_JOB; i += 1) {
    const res = await invoker.call<{ pending: boolean }>("infrastructure", "drive.archiveVideo", video, ctx);
    if (!res.ok) return res;
    if (!res.data.pending) return ok({ pending: false });
  }
  const round = input.round ?? 1;
  if (round >= MAX_ARCHIVE_ROUNDS) return err("Upstream", "Drive archive did not finish in time");
  const dispatched = await dispatchAsyncJob(invoker, "production.job.archive", { ...video, round: round + 1 }, ctx);
  if (!dispatched.ok) return dispatched;
  return ok({ pending: true });
}
