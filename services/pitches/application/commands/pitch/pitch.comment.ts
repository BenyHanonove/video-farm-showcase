// Shared invoker port, error helper, and response types
import { err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch DTO type and the paid job starter
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import { dispatchPitchJob } from "@vf/pitches/application/commands/pitch/pitch.dispatch";

// Transition pending_review -> revising and dispatch async revision job
export async function commentPitchCommand(
  invoker: Invoker,
  input: { id: string; text: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  if (typeof input.text !== "string") {
    return err("Validation", "text must be a string");
  }
  const trimmedText = input.text.trim();
  if (trimmedText.length === 0 || trimmedText.length > 2000) {
    return err("Validation", "Comment text must be between 1 and 2000 characters");
  }

  return dispatchPitchJob(invoker, input, "pitches.job.revise", { text: input.text }, ctx);
}
