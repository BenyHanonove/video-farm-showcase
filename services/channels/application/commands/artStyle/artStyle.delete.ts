// Shared invoker port and response helpers
import { err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Delete a style only when no channel, archived ones included, uses it
export async function deleteArtStyleCommand(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ deleted: true }>> {
  const style = await invoker.call("infrastructure", "artStyleRead.get", input, ctx);
  if (!style.ok) return style;

  const users: string[] = [];
  for (const archived of [false, true]) {
    const channels = await invoker.call<ChannelDto[]>("infrastructure", "channelRepo.list", { archived }, ctx);
    if (!channels.ok) return channels;
    users.push(...channels.data.filter((c) => c.defaultArtStyleId === input.id).map((c) => c.name));
  }
  if (users.length > 0) return err("Conflict", `Art style is used by: ${users.join(", ")}`);

  return invoker.call<{ deleted: true }>("infrastructure", "artStyleRepo.delete", input, ctx);
}
