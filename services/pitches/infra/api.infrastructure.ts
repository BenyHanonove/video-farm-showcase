// Shared stage type and HTTP API builder
import type { Stage } from "@vf/shared";
import { createServiceHttpApi } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = [
  "POST /channels/{channelId}/pitches/generate",
  "GET /pitches",
  "GET /pitches/{id}",
  "POST /pitches/{id}/comment",
  "POST /pitches/{id}/approve",
  "POST /pitches/{id}/reject",
  "POST /pitches/batch",
] as const;

// Provision HTTP API v2, EventBridge job rule, and publish api-url to SSM
export function createPitchesApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  return createServiceHttpApi({
    service: "pitches",
    resourcePrefix: "Pitches",
    stage,
    apiFn,
    userPoolId,
    clientId,
    protectedRoutes: PROTECTED_ROUTES,
    eventRule: {
      ruleResourceName: "PitchesJobRule",
      targetResourceName: "PitchesJobTarget",
      permissionResourceName: "AllowEventBridgeInvokePitchesApi",
      ruleNamePrefix: "pitches-jobs",
      source: "vf.pitches",
      detailType: "pitches.job.requested",
      eventBusName,
    },
  });
}
