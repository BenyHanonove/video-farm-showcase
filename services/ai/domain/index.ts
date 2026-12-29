// Shared types
import type { JsonObject, JsonValue } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import { validateCatalogModel } from "@vf/ai/domain/catalog/catalog.rules";
import { validateSetModel } from "@vf/ai/domain/model/model.rules";

// Composition root for vf-[dev-]ai-domain (no AWS permissions)
export const handler = createLayerHandler({
  "ai.validateCatalogModel": async (payload) => validateCatalogModel((payload ?? {}) as JsonObject),
  "ai.validateSetModel": async (payload, ctx) => {
    const p = (payload ?? {}) as { step?: string; body?: JsonValue };
    return validateSetModel(p.step ?? "", p.body ?? null, ctx.stage);
  },
});
