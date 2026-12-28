// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain DTO type
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// List all channels owned by the authenticated caller (read-only)
export async function listChannelsQuery(
  invoker: Invoker,
  input: { archived?: boolean },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto[]>> {
  return invoker.call<ChannelDto[]>("infrastructure", "channelRepo.list", input, ctx);
}
