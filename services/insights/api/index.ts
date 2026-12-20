// Shared runtime HTTP router factory
import { createHttpRouter } from "@vf/runtime";

// Registered insights HTTP route definitions
import { insightsRoutes } from "@vf/insights/api/routes/index";

// Create API layer handler for insights (OAuth callback is public; all others ADMIN-only)
export const createInsightsApiHandler = createHttpRouter({
  routes: insightsRoutes,
  allowedRoles: ["ADMIN"],
});
