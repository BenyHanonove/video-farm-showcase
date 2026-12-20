// Shared env keys, stage resolver, and stage type
import { EnvKey, requireStage, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered insights HTTP route definitions
import { insightsRoutes } from "@vf/insights/api/routes/routes";

// Create API layer handler for insights (OAuth callback is public; all others ADMIN-only)
export const createInsightsApiHandler = createHttpRouter({
  routes: insightsRoutes,
  allowedRoles: [UserRole.Admin],
});

// Shared invoker reused across warm invocations (28 s cap for API Gateway 30 s limit)
const invoker = new LambdaInvoker(undefined, undefined, { attemptTimeoutMs: 28_000 });
const stage: Stage = requireStage(process.env[EnvKey.Stage]);

// Composition root for vf-[dev-]insights-api
export const handler = createInsightsApiHandler(invoker, stage);
