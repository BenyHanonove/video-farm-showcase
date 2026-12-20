// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Channels application registries
import { channelsCommands } from "@vf/channels/application/commands/index";
import { channelsJobs } from "@vf/channels/application/jobs/index";
import { channelsQueries } from "@vf/channels/application/queries/index";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]channels-application
export const handler = createLayerHandler({
  ...channelsCommands(invoker),
  ...channelsQueries(invoker),
  ...channelsJobs(invoker),
});
