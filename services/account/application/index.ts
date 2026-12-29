// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Account application registries
import { accountCommands } from "@vf/account/application/commands/index";
import { accountQueries } from "@vf/account/application/queries/index";

// Shared invoker reused across warm invocations; every op answers one HTTP request, so it waits less than the API does
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 26_000 });

// Composition root for vf-[dev-]account-application
export const handler = createLayerHandler({
  ...accountCommands(invoker),
  ...accountQueries(invoker),
});
