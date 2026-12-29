// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ChannelDto, UpdateChannelInput } from "@vf/channels/domain/channel/channel.types";

// Check with the styles service
import { checkArtStyle } from "@vf/channels/application/commands/channel/channel.checkStyle";

// Rename a channel or change its niche seed, art style or voice
export async function updateChannelCommand(
  invoker: Invoker,
  input: UpdateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  if (input.artStyleId !== undefined) {
    const style = await checkArtStyle(invoker, input.artStyleId, ctx);
    if (!style.ok) return style;
  }
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.update", input, ctx);
}
