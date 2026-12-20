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

  const consumed = await invoker.call<{
    ownerId: string;
    channelId: string;
    codeVerifier: string;
    source?: "fixture";
  }>("infrastructure", "oauth.consumeState", { state: input.state }, ctx);
  if (!consumed.ok) return consumed;

  if (!consumed.data.ownerId) {
    return err("Validation", "Invalid or expired state");
  }

  // Run downstream application work under the owner stored in the consumed OAuth state
  const ownerCtx: RequestContext = {
    ...ctx,
    ownerId: consumed.data.ownerId,
  };

  const published = await publishEvent(
    invoker,
    "youtube.linked",
    {
      channelId: consumed.data.channelId,
      ownerId: consumed.data.ownerId,
      ytChannelId: `yt-${consumed.data.channelId}`,
      source: "fixture",
    },
    ownerCtx,
  );
  if (!published.ok) return published;
  return ok({ linked: true, source: "fixture" });
}
