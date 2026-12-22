// Shared stage type and HTTP API builder
import type { Stage } from "@vf/shared";
import { createServiceHttpApi } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = [
  "POST /channels/{channelId}/youtube/link",
  "DELETE /channels/{channelId}/youtube/link",
  "POST /channels/{channelId}/youtube/sync",
  "GET /channels/{channelId}/metrics",
  "GET /videos/{videoId}/metrics",
  "GET /insights/summary",
] as const;

// Provision HTTP API v2 (OAuth callback public; all others JWT-protected)
export function createInsightsApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
) {
  return createServiceHttpApi({
    service: "insights",
    resourcePrefix: "Insights",
    stage,
    apiFn,
    userPoolId,
    clientId,
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: [
      {
        resourceName: "RouteHealth",
        routeKey: "GET /health",
        throttling: { burstLimit: 10, rateLimit: 5 },
      },
      {
        resourceName: "RouteYoutubeCallback",
        routeKey: "GET /youtube/oauth/callback",
        throttling: { burstLimit: 10, rateLimit: 5 },
      },
    ],
  });
}
