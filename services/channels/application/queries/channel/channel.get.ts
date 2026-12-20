// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain DTO type
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Get a single channel by id (read-only)
export async function getChannelQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.get", input, ctx);
}
