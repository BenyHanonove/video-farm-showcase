// Shared env keys, stage resolver, and contracts
import { EnvKey, requireStage, type Invoker, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered render HTTP route definitions
import { renderRoutes } from "@vf/render/api/routes/routes";

const httpRouter = createHttpRouter({
  routes: renderRoutes,
  allowedRoles: [UserRole.Admin],
});

// Create the API layer handler
export function createRenderApiHandler(invoker: Invoker, stage: Stage) {
  return httpRouter(invoker, stage);
}

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });

// Composition root for vf-[dev-]render-api
export const handler = createRenderApiHandler(invoker, requireStage(process.env[EnvKey.Stage]));
