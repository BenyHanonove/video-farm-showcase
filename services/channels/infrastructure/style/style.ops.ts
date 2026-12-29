// Shared art style contract, response and context types
import { ArtStyleContractSchema, type ArtStyleContract, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime client for other services
import { callService, type LambdaSendClient } from "@vf/runtime";

// The check answers one HTTP request, so it cannot wait as long as paid work
const ATTEMPT_TIMEOUT_MS = 6_000;

// The caller's style from the styles service, or its NotFound
export async function getOwnedStyle(
  client: LambdaSendClient | undefined,
  stage: Stage,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleContract>> {
  const target = { owner: "styles", fn: "internal", stage, attemptTimeoutMs: ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "style.get", { id }, ctx, ArtStyleContractSchema);
}
