// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// AI application registries
import { aiCommands } from "@vf/ai/application/commands/index";
import { aiQueries } from "@vf/ai/application/queries/index";

// Shared invoker reused across warm invocations; every op answers one HTTP request, so it waits less than the API does
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 26_000 });

// Composition root for vf-[dev-]ai-application
export const handler = createLayerHandler({
  ...aiCommands(invoker),
  ...aiQueries(invoker),
});
