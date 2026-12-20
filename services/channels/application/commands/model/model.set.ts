// Shared invoker port and response types
import { err, type Invoker, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { ValidatedSetModel } from "@vf/channels/domain/model/model.types";

// Validate and save a per-channel model override
export async function setModelCommand(
  invoker: Invoker,
  input: {
    channelId: string;
    step: string;
    provider?: JsonValue;
    model?: JsonValue;
    params?: JsonValue;
    fallbackModel?: JsonValue;
  },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const { channelId, step, ...body } = input;
  const owned = await invoker.call("infrastructure", "channelRepo.get", { id: channelId }, ctx);
  if (!owned.ok) return owned;

  const validated = await invoker.call<ValidatedSetModel>("domain", "channel.validateSetModel", {
    step,
    body,
  }, ctx);
  if (!validated.ok) return validated;

  const valid = await invoker.call<{ valid: boolean }>("infrastructure", "modelRepo.isModelValid", {
    provider: validated.data.provider,
    model: validated.data.model,
  }, ctx);
  if (!valid.ok) return valid;
  if (!valid.data.valid) {
    return err("Validation", `Unknown model "${validated.data.model}" for provider "${validated.data.provider}"`);
  }

  return invoker.call("infrastructure", "modelRepo.put", {
    channelId,
    ...validated.data,
  }, ctx);
}
