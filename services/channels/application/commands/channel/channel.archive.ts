// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Archive a channel; nothing is deleted
export async function archiveChannelCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.setStatus", { ...input, action: "archive" }, ctx);
}
