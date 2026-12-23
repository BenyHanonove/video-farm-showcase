// Shared DTO validation and invoker port types
import {
  ok,
  parseInputDto,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Key request contract
import { SaveKeyRequestSchema, type KeySavedDto } from "@vf/channels/domain/user/user.schema";

// Store the caller's OpenRouter key, then flag it in their settings
export async function saveKeyCommand(
  invoker: Invoker,
  input: JsonObject,
  ctx: RequestContext,
): Promise<LayerResponse<KeySavedDto>> {
  const parsed = parseInputDto(SaveKeyRequestSchema, input, "SaveKeyRequest");
  if (!parsed.ok) return parsed;

  const saved = await invoker.call<JsonValue>("infrastructure", "userKey.save", parsed.data, ctx);
  if (!saved.ok) return saved;

  const flagged = await invoker.call<JsonValue>("infrastructure", "userRepo.setHasOpenRouterKey", {}, ctx);
  if (!flagged.ok) return flagged;
  return ok({ hasOpenRouterKey: true });
}
