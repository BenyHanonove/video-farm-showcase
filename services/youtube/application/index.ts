// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// YouTube application registries
import { youtubeCommands } from "@vf/youtube/application/commands/index";
import { youtubeQueries } from "@vf/youtube/application/queries/index";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]youtube-application
export const handler = createLayerHandler({
  ...youtubeCommands(invoker),
  ...youtubeQueries(invoker),
});
