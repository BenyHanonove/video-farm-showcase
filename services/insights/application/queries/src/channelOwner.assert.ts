// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Enforce channel ownership before executing channel-scoped operations
export async function assertChannelOwner(
  invoker: Invoker,
  channelId: string,
  ctx: RequestContext,
): Promise<LayerResponse<{ channelId: string; ownerId: string }>> {
  const ch = await invoker.call<{ channelId: string; ownerId: string } | null>(
    "infrastructure",
    "channel.get",
    { channelId, ownerId: ctx.ownerId },
    ctx,
  );
  if (!ch.ok) return ch;
  if (!ch.data || ch.data.ownerId !== ctx.ownerId) {
    return err("Forbidden", "Channel does not belong to caller");
  }
  return ok(ch.data);
}
