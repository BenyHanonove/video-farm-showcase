// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Production application registries
import { productionCommands } from "@vf/production/application/commands/index";
import { productionJobs } from "@vf/production/application/jobs/index";
import { productionQueries } from "@vf/production/application/queries/index";
import { productionSteps } from "@vf/production/application/steps/index";

// Shared invoker reused across warm invocations
// Image and narration steps outlast the default 120s wait, so wait as long as the 300s infrastructure Lambda runs
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 310_000 });

// Composition root for vf-[dev-]production-application
export const handler = createLayerHandler({
  ...productionCommands(invoker),
  ...productionJobs(invoker),
  ...productionQueries(invoker),
  ...productionSteps(invoker),
});
