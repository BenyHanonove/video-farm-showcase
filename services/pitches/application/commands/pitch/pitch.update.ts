// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import type { UpdatePitchRequest } from "@vf/pitches/domain/pitches.contract";

// Edit a pitch that is still in review
export async function updatePitchCommand(
  invoker: Invoker,
  input: UpdatePitchRequest & { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.update", input, ctx);
}
