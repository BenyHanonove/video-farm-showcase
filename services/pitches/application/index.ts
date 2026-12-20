// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Pitches application registries
import { pitchesCommands } from "@vf/pitches/application/commands/index";
import { pitchesJobs } from "@vf/pitches/application/jobs/index";
import { pitchesQueries } from "@vf/pitches/application/queries/index";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]pitches-application
export const handler = createLayerHandler({
  ...pitchesCommands(invoker),
  ...pitchesQueries(invoker),
  ...pitchesJobs(invoker),
});
