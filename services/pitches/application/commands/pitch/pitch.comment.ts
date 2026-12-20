// Shared invoker port, async job dispatcher, validation helper, and response types
import { dispatchAsyncJob, requireNonEmpty, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// Transition pending_review -> revising and dispatch async revision job
export async function commentPitchCommand(
  invoker: Invoker,
  input: { id: string; text: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const missing = requireNonEmpty(input.text, "Comment text is required");
  if (missing) return missing;

  const updated = await invoker.call<PitchDto>("infrastructure", "pitchRepo.setRevising", input, ctx);
  if (!updated.ok) return updated;

  const dispatched = await dispatchAsyncJob(
    invoker,
    "pitches.job.revise",
    { id: input.id, channelId: updated.data.channelId, text: input.text },
    ctx,
  );
  if (!dispatched.ok) {
    await invoker.call("infrastructure", "pitchRepo.revertRevising", {
      id: input.id,
      channelId: updated.data.channelId,
    }, ctx);
    return dispatched;
  }

  return updated;
}
