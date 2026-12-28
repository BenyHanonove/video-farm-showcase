// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain pitch DTO type and the paid job starter
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import { dispatchPitchJob } from "@vf/pitches/application/commands/pitch/pitch.dispatch";

// Start an async job that draws a new thumbnail, optionally following the owner's note
export async function regenerateThumbnailPitchCommand(
  invoker: Invoker,
  input: { id: string; note?: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return dispatchPitchJob(invoker, input, "pitches.job.thumbnail", { note: input.note }, ctx);
}
