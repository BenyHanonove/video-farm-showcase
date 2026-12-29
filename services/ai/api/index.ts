// Shared env keys, stage resolver, and contracts
import { EnvKey, requireStage, type Invoker, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered ai HTTP route definitions
import { aiRoutes } from "@vf/ai/api/routes/routes";

const httpRouter = createHttpRouter({
  routes: aiRoutes,
  allowedRoles: [UserRole.Admin],
});

// Create the API layer handler (HTTP requests only; this service has no jobs)
export function createAiApiHandler(invoker: Invoker, stage: Stage) {
  return httpRouter(invoker, stage);
}

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });

// Composition root for vf-[dev-]ai-api
export const handler = createAiApiHandler(invoker, requireStage(process.env[EnvKey.Stage]));
