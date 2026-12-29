// Shared channel contract, response and context types
import { ChannelContractSchema, type ChannelContract, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime client for other services
import { callService, type LambdaSendClient } from "@vf/runtime";

// The caller's channel from the channels service, or its NotFound
export async function getOwnedChannel(
  client: LambdaSendClient | undefined,
  stage: Stage,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelContract>> {
  return callService(client, { owner: "channels", fn: "internal", stage }, "channel.get", { id }, ctx, ChannelContractSchema);
}
