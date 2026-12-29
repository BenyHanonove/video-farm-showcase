// Shared stage type and shared API route attacher
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = ["GET /render/fleet"] as const;
const PUBLIC_ROUTES = ["GET /render/health"] as const;

export interface SharedApiConfig {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach render routes to the shared HTTP API
export function createRenderApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  sharedApi: SharedApiConfig,
) {
  attachServiceRoutes({
    service: "render",
    stage,
    apiId: sharedApi.apiId,
    authorizerId: sharedApi.authorizerId,
    executionArn: sharedApi.executionArn,
    apiFn,
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: PUBLIC_ROUTES,
  });
}
