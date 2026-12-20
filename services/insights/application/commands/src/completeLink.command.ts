// Shared invoker port, EventBridge publisher, and response helpers
import { err, ok, publishEvent, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

export async function completeLinkCommand(
  invoker: Invoker,
  input: { code?: string; state?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ linked: boolean; source?: "fixture" }>> {
  if (!input.state || !input.code) {
    return err("Validation", "Missing code or state parameter");
  }
  if (ctx.stage === "live") {
    return err("NotImplemented", "YouTube OAuth token exchange is not implemented", {
      code: "NOT_IMPLEMENTED",
    });
  }

  const consumed = await invoker.call<{ channelId: string }>(
    "infrastructure",
    "oauth.consumeState",
    { state: input.state },
    ctx,
  );
  if (!consumed.ok) return consumed;

  await publishEvent(
    invoker,
    "youtube.linked",
    {
      channelId: consumed.data.channelId,
      ytChannelId: `yt-${consumed.data.channelId}`,
      source: "fixture",
    },
    ctx,
  );
  return ok({ linked: true, source: "fixture" });
}
