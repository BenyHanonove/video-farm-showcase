// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Pause a channel so no new pitches or builds start
export async function pauseChannelCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.setStatus", { ...input, action: "pause" }, ctx);
}
