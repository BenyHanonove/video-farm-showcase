// Shared invoker port, error helper, and response types
import { err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// Reject a pitch while preserving topicKey in the dedupe history
export async function rejectPitchCommand(
  invoker: Invoker,
  input: { id: string; timestamp?: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  if (input.reason !== undefined) {
    if (typeof input.reason !== "string" || input.reason.trim().length > 2000) {
      return err("Validation", "reason must be a string of at most 2000 characters");
    }
  }
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.reject", input, ctx);
}
