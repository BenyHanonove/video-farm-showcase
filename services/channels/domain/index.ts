// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import { validateBible } from "@vf/channels/domain/bible/bible.rules";
import { validateCreateChannel } from "@vf/channels/domain/channel/channel.rules";

// Composition root for vf-[dev-]channels-domain (no AWS permissions)
export const handler = createLayerHandler({
  "channel.validateCreate": async (payload) => validateCreateChannel(payload),
  "channel.validateBible": async (payload) => validateBible(payload),
});
