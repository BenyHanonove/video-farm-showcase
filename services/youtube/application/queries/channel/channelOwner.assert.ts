// Shared invoker port, channel contract, and response helpers
import { ok, type ChannelContract, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Enforce channel ownership via channels-internal (returns NotFound for another owner's channel)
export async function assertChannelOwner(
  invoker: Invoker,
  channelId: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelContract>> {
  const ch = await invoker.call<ChannelContract>(
    "infrastructure",
    "channel.get",
    { id: channelId },
    ctx,
  );
  if (!ch.ok) return ch;
  return ok(ch.data);
}
