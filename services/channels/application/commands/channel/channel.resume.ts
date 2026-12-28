// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Resume a paused channel
export async function resumeChannelCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.setStatus", { ...input, action: "resume" }, ctx);
}
