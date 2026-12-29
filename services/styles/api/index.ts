// Shared env keys, stage resolver, and contracts
import { EnvKey, requireStage, type Invoker, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered styles HTTP route definitions
import { stylesRoutes } from "@vf/styles/api/routes/routes";

const httpRouter = createHttpRouter({
  routes: stylesRoutes,
  allowedRoles: [UserRole.Admin],
});

// Create the API layer handler (HTTP requests only; this service has no jobs)
export function createStylesApiHandler(invoker: Invoker, stage: Stage) {
  return httpRouter(invoker, stage);
}

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });

// Composition root for vf-[dev-]styles-api
export const handler = createStylesApiHandler(invoker, requireStage(process.env[EnvKey.Stage]));
