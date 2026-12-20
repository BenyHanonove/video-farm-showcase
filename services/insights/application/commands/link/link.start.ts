// Shared invoker port and response helpers
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Internal ownership check helper
import { assertChannelOwner } from "@vf/insights/application/queries/channel/channelOwner.assert";

export async function startLinkCommand(
  invoker: Invoker,
  input: { channelId: string; redirectUri: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ url: string }>> {
  const owned = await assertChannelOwner(invoker, input.channelId, ctx);
  if (!owned.ok) return owned;

  const created = await invoker.call<{
    state: string;
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
  }>("infrastructure", "oauth.createState", input, ctx);
  if (!created.ok) return created;

  const url = await invoker.call<string>("domain", "insights.buildConsentUrl", created.data, ctx);
  if (!url.ok) return url;
  return ok({ url: url.data });
}
