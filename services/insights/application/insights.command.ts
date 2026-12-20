// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Shared ownership check helper from queries layer
import { assertChannelOwner } from "@vf/insights/application/insights.query";

export async function startLinkCommand(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ url: string }>> {
  const owned = await assertChannelOwner(invoker, input.channelId, ctx);
  if (!owned.ok) return owned;
  const created = await invoker.call<{ state: string; clientId: string; redirectUri: string }>(
    "infrastructure",
    "oauth.createState",
    input,
    ctx,
  );
  if (!created.ok) return created;
  const url = await invoker.call<string>("domain", "insights.buildConsentUrl", created.data, ctx);
  if (!url.ok) return url;
  return ok({ url: url.data });
}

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

  await invoker.call(
    "infrastructure",
    "events.publish",
    {
      detailType: "youtube.linked",
      detail: {
        channelId: consumed.data.channelId,
        ytChannelId: `yt-${consumed.data.channelId}`,
        source: "fixture",
      },
    },
    ctx,
  );
  return ok({ linked: true, source: "fixture" });
}

export async function unlinkCommand(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ unlinked: boolean }>> {
  const owned = await assertChannelOwner(invoker, input.channelId, ctx);
  if (!owned.ok) return owned;
  return invoker.call("infrastructure", "youtube.unlink", input, ctx);
}

export async function syncNowCommand(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ synced: boolean; rows: number }>> {
  const owned = await assertChannelOwner(invoker, input.channelId, ctx);
  if (!owned.ok) return owned;
  return invoker.call("infrastructure", "youtube.syncChannel", input, ctx);
}
