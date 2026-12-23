// Shared response helpers and invoker port types
import { ok, type Invoker, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Key response contract
import type { KeyDeletedDto } from "@vf/channels/domain/user/user.schema";

// Delete the caller's OpenRouter key, then clear the flag in their settings
export async function deleteKeyCommand(invoker: Invoker, ctx: RequestContext): Promise<LayerResponse<KeyDeletedDto>> {
  const deleted = await invoker.call<JsonValue>("infrastructure", "userKey.delete", {}, ctx);
  if (!deleted.ok) return deleted;

  const flagged = await invoker.call<JsonValue>("infrastructure", "userRepo.clearHasOpenRouterKey", {}, ctx);
  if (!flagged.ok) return flagged;
  return ok({ hasOpenRouterKey: false });
}
