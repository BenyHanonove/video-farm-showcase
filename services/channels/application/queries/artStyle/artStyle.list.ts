// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain DTO type
import type { ArtStyleDto } from "@vf/channels/domain/artStyle/artStyle.schema";

// List the caller's art styles (read-only)
export async function listArtStylesQuery(invoker: Invoker, ctx: RequestContext): Promise<LayerResponse<ArtStyleDto[]>> {
  return invoker.call<ArtStyleDto[]>("infrastructure", "artStyleRead.list", {}, ctx);
}
