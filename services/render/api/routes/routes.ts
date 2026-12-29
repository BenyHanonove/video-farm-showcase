// Runtime route type
import type { RouteDefinition } from "@vf/runtime";

// Registered render HTTP routes
import { healthGetRoute } from "@vf/render/api/routes/src/health.get";
import { renderFleetGetRoute } from "@vf/render/api/routes/src/renderFleet.get";

export const renderRoutes: RouteDefinition[] = [
  healthGetRoute,
  renderFleetGetRoute,
];
