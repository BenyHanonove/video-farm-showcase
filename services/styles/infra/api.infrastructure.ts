// Shared stage type and the route builder of the shared HTTP API
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

// All JWT-protected routes for the styles service
const PROTECTED_ROUTES = [
  "POST /art-styles",
  "GET /art-styles",
  "PATCH /art-styles/{id}",
  "DELETE /art-styles/{id}",
] as const;

// Identifiers of the shared API that core publishes to SSM
export interface SharedApiIds {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach the styles routes to the shared HTTP API
export function createStylesApi(stage: Stage, apiFn: sst.aws.Function, shared: SharedApiIds): void {
  attachServiceRoutes({
    service: "styles",
    stage,
    ...shared,
    apiFn: { arn: apiFn.arn, name: apiFn.name },
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: ["GET /styles/health"],
  });
}
