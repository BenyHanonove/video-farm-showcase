// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import { validateCreateChannel } from "@vf/channels/domain/channel";

// Composition root for vf-[dev-]channels-domain (no AWS permissions)
export const handler = createLayerHandler({
  "channel.validateCreate": async (payload) => validateCreateChannel(payload),
});
