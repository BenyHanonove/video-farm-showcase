// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Styles application registries
import { stylesCommands } from "@vf/styles/application/commands/index";
import { stylesQueries } from "@vf/styles/application/queries/index";

// Shared invoker reused across warm invocations; every op answers one HTTP request, so it waits less than the API does
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 26_000 });

// Composition root for vf-[dev-]styles-application
export const handler = createLayerHandler({
  ...stylesCommands(invoker),
  ...stylesQueries(invoker),
});
