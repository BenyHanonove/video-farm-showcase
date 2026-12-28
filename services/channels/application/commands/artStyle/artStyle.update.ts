// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ArtStyleDto, UpdateArtStyleInput } from "@vf/channels/domain/artStyle/artStyle.schema";

// Edit a style of the caller's library
export async function updateArtStyleCommand(
  invoker: Invoker,
  input: UpdateArtStyleInput,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleDto>> {
  return invoker.call<ArtStyleDto>("infrastructure", "artStyleRepo.update", input, ctx);
}
