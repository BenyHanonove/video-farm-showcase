// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types shared between layers
import type { ChannelDto, CreateChannelInput, ValidatedCreateChannel } from "@vf/channels/domain/channel/channel.types";

// Validate create input in domain, then persist in infrastructure
export async function createChannelCommand(
  invoker: Invoker,
  input: CreateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const validated = await invoker.call<ValidatedCreateChannel>("domain", "channel.validateCreate", input, ctx);
  if (!validated.ok) return validated;
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.put", validated.data, ctx);
}
