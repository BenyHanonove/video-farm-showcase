// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types shared between layers
import type {
  ChannelDto,
  CreateChannelInput,
  ValidatedCreateChannel,
} from "@vf/channels/domain/channel";

// Validate create input in domain, then persist in infrastructure
export async function createChannelUseCase(
  invoker: Invoker,
  input: CreateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const validated = await invoker.call<ValidatedCreateChannel>(
    "domain",
    "channel.validateCreate",
    input,
    ctx,
  );
  if (!validated.ok) return validated;

  return invoker.call<ChannelDto>("infrastructure", "channelRepo.put", validated.data, ctx);
}

// List all channels owned by the authenticated caller
export async function listChannelsUseCase(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto[]>> {
  return invoker.call<ChannelDto[]>("infrastructure", "channelRepo.list", {}, ctx);
}
