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
  // A default style must be one of the caller's own
  if (input.defaultArtStyleId) {
    const style = await invoker.call("infrastructure", "artStyleRead.get", { id: input.defaultArtStyleId }, ctx);
    if (!style.ok) return style;
  }
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.update", input, ctx);
}
