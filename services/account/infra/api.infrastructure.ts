// Shared stage type and the route builder of the shared HTTP API
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

// All JWT-protected routes for the account service
const PROTECTED_ROUTES = [
  "GET /me/openrouter-key",
  "PUT /me/openrouter-key",
  "DELETE /me/openrouter-key",
  "GET /me/drive",
  "DELETE /me/drive",
  "POST /me/drive/authorize",
  "POST /me/drive/complete",
] as const;

// Identifiers of the shared API that core publishes to SSM
export interface SharedApiIds {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach the account routes to the shared HTTP API
export function createAccountApi(stage: Stage, apiFn: sst.aws.Function, shared: SharedApiIds): void {
  attachServiceRoutes({
    service: "account",
    stage,
    ...shared,
    apiFn: { arn: apiFn.arn, name: apiFn.name },
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: ["GET /account/health"],
  });
}
