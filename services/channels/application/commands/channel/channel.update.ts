// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ChannelDto, UpdateChannelInput } from "@vf/channels/domain/channel/channel.types";

// Rename a channel or change its niche seed or default art style
export async function updateChannelCommand(
  invoker: Invoker,
  input: UpdateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.update", input, ctx);
}
