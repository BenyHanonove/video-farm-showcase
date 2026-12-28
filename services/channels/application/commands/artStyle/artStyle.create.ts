// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ArtStyleDto, CreateArtStyleRequest } from "@vf/channels/domain/artStyle/artStyle.schema";

// Add a style to the caller's library
export async function createArtStyleCommand(
  invoker: Invoker,
  input: CreateArtStyleRequest,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleDto>> {
  return invoker.call<ArtStyleDto>("infrastructure", "artStyleRepo.put", input, ctx);
}
