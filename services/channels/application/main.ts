// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application use cases
import { createChannelUseCase, listChannelsUseCase } from "@vf/channels/application/use-cases";

// Domain input types
import type { CreateChannelInput } from "@vf/channels/domain/channel";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]channels-application
export const handler = createLayerHandler({
  "channels.command.create": (payload, ctx) =>
    createChannelUseCase(invoker, payload as CreateChannelInput, ctx),
  "channels.query.list": (_payload, ctx) => listChannelsUseCase(invoker, ctx),
});
