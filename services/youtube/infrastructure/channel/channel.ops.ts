// Shared channel contract, response and context types
import { ChannelContractSchema, type ChannelContract, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime client for other services
import { callService, type LambdaSendClient } from "@vf/runtime";

// Three attempts of this length stay well inside the 120 s infrastructure Lambda
const ATTEMPT_TIMEOUT_MS = 10_000;

// The caller's channel from the channels service, or its NotFound
export async function getOwnedChannel(
  client: LambdaSendClient | undefined,
  stage: Stage,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelContract>> {
  const target = { owner: "channels", fn: "internal", stage, attemptTimeoutMs: ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "channel.get", { id }, ctx, ChannelContractSchema);
}
