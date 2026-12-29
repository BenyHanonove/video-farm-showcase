// Shared channel count contract, response and context types
import {
  ChannelCountContractSchema,
  type ChannelCountContract,
  type LayerResponse,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime client for other services
import { callService, type LambdaSendClient } from "@vf/runtime";

// Three attempts of this length stay inside the 25 s infrastructure Lambda
const ATTEMPT_TIMEOUT_MS = 6_000;

// How many of the caller's channels use a style, as the channels service counts them
export async function countChannelsByStyle(
  client: LambdaSendClient | undefined,
  stage: Stage,
  artStyleId: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelCountContract>> {
  const target = { owner: "channels", fn: "internal", stage, attemptTimeoutMs: ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "channel.countByArtStyle", { artStyleId }, ctx, ChannelCountContractSchema);
}
