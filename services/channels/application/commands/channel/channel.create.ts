// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types shared between layers
import type { ChannelDto, CreateChannelInput, ValidatedCreateChannel } from "@vf/channels/domain/channel/channel.types";

// Check with the styles service
import { checkArtStyle } from "@vf/channels/application/commands/channel/channel.checkStyle";

// Validate create input in domain, check the art style, then persist in infrastructure
export async function createChannelCommand(
  invoker: Invoker,
  input: CreateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const validated = await invoker.call<ValidatedCreateChannel>("domain", "channel.validateCreate", input, ctx);
  if (!validated.ok) return validated;

  const style = await checkArtStyle(invoker, validated.data.artStyleId, ctx);
  if (!style.ok) return style;
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.put", validated.data, ctx);
}
