// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// Reject a pitch while preserving topicKey in the dedupe history
export async function rejectPitchCommand(
  invoker: Invoker,
  input: { id: string; timestamp?: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.reject", input, ctx);
}
