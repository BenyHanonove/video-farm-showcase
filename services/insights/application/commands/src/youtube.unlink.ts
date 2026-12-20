// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Internal ownership check helper
import { assertChannelOwner } from "@vf/insights/application/queries/src/assertChannelOwner.query";

export async function unlinkCommand(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ unlinked: boolean }>> {
  const owned = await assertChannelOwner(invoker, input.channelId, ctx);
  if (!owned.ok) return owned;
  return invoker.call("infrastructure", "youtube.unlink", input, ctx);
}
