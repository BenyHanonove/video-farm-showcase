// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Directly edit channel bible with domain validation and optimistic concurrency
export async function editBibleCommand(
  invoker: Invoker,
  input: { id: string; bible: JsonValue; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const validated = await invoker.call<ChannelBible>("domain", "channel.validateBible", input.bible, ctx);
  if (!validated.ok) return validated;

  return invoker.call<ChannelDto>("infrastructure", "channelRepo.saveBible", {
    id: input.id,
    bible: validated.data,
    timestamp: input.timestamp,
    lastEditor: "api",
    mode: "edit",
  }, ctx);
}
