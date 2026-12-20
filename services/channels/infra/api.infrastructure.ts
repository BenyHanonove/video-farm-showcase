// Shared stage type and HTTP API builder
import type { Stage } from "@vf/shared";
import { createServiceHttpApi } from "@vf/runtime/infra/index";

// All JWT-protected routes for the channels service
const PROTECTED_ROUTES = [
  "POST /channels",
  "GET /channels",
  "GET /channels/{id}",
  "POST /channels/{id}/bible/generate",
  "POST /channels/{id}/bible/comment",
  "PUT /channels/{id}/bible",
  "POST /channels/{id}/bible/approve",
  "PUT /channels/{id}/models/{step}",
  "GET /channels/{id}/models",
  "GET /models",
] as const;

// Provision HTTP API v2, EventBridge job rule, and publish api-url to SSM
export function createChannelsApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  return createServiceHttpApi({
    service: "channels",
    resourcePrefix: "Channels",
    stage,
    apiFn,
    userPoolId,
    clientId,
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: [{ resourceName: "RouteHealth", routeKey: "GET /health" }],
    eventRule: {
      ruleResourceName: "ChannelsJobRule",
      targetResourceName: "ChannelsJobTarget",
      permissionResourceName: "AllowEventBridgeInvokeChannelsApi",
      ruleNamePrefix: "channels-jobs",
      source: "vf.channels",
      detailType: "channels.job.requested",
      eventBusName,
    },
  });
}
