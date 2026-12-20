// Shared invoker port, EventBridge publisher, and response types
import { publishEvent, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO type
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Approve a ready bible, activate channel, and publish channel.bible.approved
export async function approveBibleCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const approved = await invoker.call<ChannelDto>("infrastructure", "channelRepo.approveBible", input, ctx);
  if (!approved.ok) return approved;

  await publishEvent(invoker, "channel.bible.approved", { channelId: input.id }, ctx);
  return approved;
}
