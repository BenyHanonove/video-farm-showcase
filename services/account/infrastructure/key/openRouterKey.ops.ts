// Shared config error, response helpers and the reply contract
import { ConfigError, err, logger, ok, type LayerResponse, type OpenRouterKeyContract, type RequestContext, type Stage } from "@vf/shared";

// Runtime key lookup (the user's own key, else the stage key)
import { isSafeUserId, resolveProviderKey, type SecureReader } from "@vf/runtime";

// The key an owner's AI calls are paid with; the reply is the only place the value may appear
export async function getOpenRouterKey(read: SecureReader, stage: Stage, ctx: RequestContext): Promise<LayerResponse<OpenRouterKeyContract>> {
  if (!isSafeUserId(ctx.ownerId)) return err("Validation", "Invalid owner id");
  try {
    const apiKey = await resolveProviderKey("openrouter", stage, read, ctx.ownerId);
    if (apiKey) return ok({ apiKey });
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      // The name only, because a message could quote the value
      const reason = error instanceof Error ? error.name : "unknown error";
      logger.error(new Error(`Reading the OpenRouter key failed: ${reason}`), { requestId: ctx.requestId });
      return err("Upstream", "Could not read the OpenRouter key");
    }
  }
  return err("Policy", "No OpenRouter key is set. Add one in the dashboard Settings.");
}
