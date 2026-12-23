// Shared types
import type { JsonObject, JsonValue } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import { validateBible } from "@vf/channels/domain/bible/bible.rules";
import { validateCatalogModel } from "@vf/channels/domain/catalog/catalog.rules";
import { validateCreateChannel } from "@vf/channels/domain/channel/channel.rules";
import { validateSetModel } from "@vf/channels/domain/model/model.rules";

// Composition root for vf-[dev-]channels-domain (no AWS permissions)
export const handler = createLayerHandler({
  "channel.validateCreate": async (payload) => validateCreateChannel(payload),
  "channel.validateBible": async (payload) => validateBible(payload),
  "channel.validateCatalogModel": async (payload) => validateCatalogModel((payload ?? {}) as JsonObject),
  "channel.validateSetModel": async (payload, ctx) => {
    const p = (payload ?? {}) as { step?: string; body?: JsonValue };
    return validateSetModel(p.step ?? "", p.body ?? null, ctx.stage);
  },
});
