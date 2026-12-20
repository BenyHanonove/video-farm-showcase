// Shared stage type and HTTP API builder
import type { Stage } from "@vf/shared";
import { createServiceHttpApi } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = [
  "GET /videos",
  "GET /videos/{id}",
  "POST /videos/{id}/approve",
  "POST /videos/{id}/changes",
  "POST /videos/{id}/reject",
  "POST /videos/{id}/retry",
  "POST /videos/{id}/mark-published",
  "GET /costs",
  "GET /render/fleet",
] as const;

// Provision HTTP API v2, pitch.approved EventBridge rule, and publish api-url to SSM
export function createProductionApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  return createServiceHttpApi({
    service: "production",
    resourcePrefix: "Production",
    stage,
    apiFn,
    userPoolId,
    clientId,
    protectedRoutes: PROTECTED_ROUTES,
    eventRule: {
      ruleResourceName: "PitchApprovedRule",
      targetResourceName: "PitchApprovedTarget",
      permissionResourceName: "AllowEventBridgeInvokeProductionApi",
      ruleNamePrefix: "production-pitch-approved",
      source: "vf.pitches",
      detailType: "pitch.approved",
      eventBusName,
    },
  });
}
