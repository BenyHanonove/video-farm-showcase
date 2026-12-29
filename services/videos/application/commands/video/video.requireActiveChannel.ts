// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// A resumed build skips LoadContext, so whatever restarts one checks the channel first
export async function requireActiveChannel(
  invoker: Invoker,
  channelId: string,
  ctx: RequestContext,
): Promise<LayerResponse<true>> {
  const channel = await invoker.call<{ status: string; bibleStatus: string }>("infrastructure", "build.loadContext", { channelId }, ctx);
  if (!channel.ok) return channel;
  if (channel.data.status !== "active" || channel.data.bibleStatus !== "approved") {
    return err("Policy", "Channel must be active with an approved bible");
  }
  return ok(true);
}
