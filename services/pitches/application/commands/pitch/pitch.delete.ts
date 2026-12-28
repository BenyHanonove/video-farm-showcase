// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// Delete a pitch that is still in review
export async function deletePitchCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.delete", input, ctx);
}
