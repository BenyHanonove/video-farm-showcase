// Shared invoker port, contract and response helpers
import { err, type ChannelCountContract, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Delete a style only when channels, archived ones included, report that none uses it
export async function deleteArtStyleCommand(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ deleted: true }>> {
  const style = await invoker.call("infrastructure", "artStyleRead.get", input, ctx);
  if (!style.ok) return style;

  // A count that cannot be read keeps the style
  const used = await invoker.call<ChannelCountContract>("infrastructure", "channelRead.countByArtStyle", input, ctx);
  if (!used.ok) return used;
  const { count } = used.data;
  if (count > 0) return err("Conflict", `This style is used by ${count} ${count === 1 ? "channel" : "channels"}`);

  return invoker.call<{ deleted: true }>("infrastructure", "artStyleRepo.delete", input, ctx);
}
