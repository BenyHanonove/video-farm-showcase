// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Insights application registries
import { insightsCommands } from "@vf/insights/application/commands/index";
import { insightsQueries } from "@vf/insights/application/queries/index";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]insights-application
export const handler = createLayerHandler({
  ...insightsCommands(invoker),
  ...insightsQueries(invoker),
});
