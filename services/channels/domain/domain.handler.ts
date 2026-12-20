// Shared types
import type { JsonValue } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import {
  validateBible,
  validateCreateChannel,
  validateSetModel,
} from "@vf/channels/domain/channel.domain";

// Composition root for vf-[dev-]channels-domain (no AWS permissions)
export const handler = createLayerHandler({
  "channel.validateCreate": async (payload) => validateCreateChannel(payload),
  "channel.validateBible": async (payload) => validateBible(payload),
  "channel.validateSetModel": async (payload) => {
    const p = (payload ?? {}) as { step?: string; body?: JsonValue };
    return validateSetModel(p.step ?? "", p.body ?? null);
  },
});
