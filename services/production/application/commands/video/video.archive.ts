// Shared invoker port, job dispatch and response helpers
import { dispatchAsyncJob, err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types and archive rule
import { ARCHIVABLE_STATUSES, type VideoDto } from "@vf/production/domain/video.domain";

// Archive a rendered video to Drive in an async job (uploads outlive the request)
export async function archiveVideoCommand(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ accepted: true }>> {
  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!video.ok) return video;
  if (!video.data.package?.videoKey) return err("Conflict", "Video has no rendered file yet");
  if (!ARCHIVABLE_STATUSES.includes(video.data.status)) {
    return err("Conflict", `Only finished videos can be archived (status is "${video.data.status}")`);
  }
  const dispatched = await dispatchAsyncJob(
    invoker,
    "production.job.archive",
    { channelId: video.data.channelId, videoId: video.data.id },
    ctx,
  );
  if (!dispatched.ok) return dispatched;
  return ok({ accepted: true });
}
