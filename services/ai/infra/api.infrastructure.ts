// Shared stage type and the route builder of the shared HTTP API
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

// All JWT-protected routes for the ai service
const PROTECTED_ROUTES = [
  "GET /models",
  "GET /models/catalog",
  "POST /models/catalog",
  "GET /me/models",
  "PUT /me/models",
  "GET /prompts",
  "PUT /prompts/{key}",
  "DELETE /prompts/{key}",
  "GET /channels/{id}/models",
  "PUT /channels/{id}/models/{step}",
] as const;

// Identifiers of the shared API that core publishes to SSM
export interface SharedApiIds {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach the ai routes to the shared HTTP API
export function createAiApi(stage: Stage, apiFn: sst.aws.Function, shared: SharedApiIds): void {
  attachServiceRoutes({
    service: "ai",
    stage,
    ...shared,
    apiFn: { arn: apiFn.arn, name: apiFn.name },
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: ["GET /ai/health"],
  });
}
