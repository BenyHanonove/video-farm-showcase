// Shared art style contract, response and context types
import { ArtStyleContractSchema, type ArtStyleContract, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime client for other services
import { callService, type LambdaSendClient } from "@vf/runtime";

// Only background jobs read a style: a little longer than the 15 s the callee may take
const ATTEMPT_TIMEOUT_MS = 16_000;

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
