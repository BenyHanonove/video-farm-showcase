// Shared stage type and route builder for the shared HTTP API
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = [
  "GET /youtube/links",
  "POST /channels/{channelId}/youtube/link",
  "DELETE /channels/{channelId}/youtube/link",
  "POST /channels/{channelId}/youtube/sync",
  "GET /channels/{channelId}/metrics",
  "GET /videos/{videoId}/metrics",
  "GET /insights/summary",
] as const;

// Identifiers of the shared API that core publishes to SSM
export interface SharedApiIds {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach youtube routes to the shared HTTP API.
// Throttle note: HTTP API v2 RouteSettings belong to core's $default stage, so attachServiceRoutes
// cannot set the former per-route throttle (rate 5, burst 10) on GET /youtube/oauth/callback.
// It uses the shared stage throttle (40/80), backed by single-use conditional state deletion with 10-min TTL.
export function createYoutubeApi(stage: Stage, apiFn: sst.aws.Function, shared: SharedApiIds): void {
  attachServiceRoutes({
    service: "youtube",
    stage,
    ...shared,
    apiFn: { arn: apiFn.arn, name: apiFn.name },
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: ["GET /youtube/health", "GET /youtube/oauth/callback"],
  });
}
