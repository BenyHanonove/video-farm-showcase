// Shared env keys and stage type
import { EnvKey, type Stage } from "@vf/shared";

// Runtime HTTP router factory and Lambda invoker
import { createHttpRouter, LambdaInvoker, UserRole } from "@vf/runtime";

// Registered insights HTTP route definitions
import { insightsRoutes } from "@vf/insights/api/routes/routes";

// Create API layer handler for insights (OAuth callback is public; all others ADMIN-only)
export const createInsightsApiHandler = createHttpRouter({
  routes: insightsRoutes,
  allowedRoles: [UserRole.Admin],
});

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();
const stage: Stage = process.env[EnvKey.Stage] === "live" ? "live" : "dev";

// Composition root for vf-[dev-]insights-api
export const handler = createInsightsApiHandler(invoker, stage);
