// Shared invoker port, async job dispatcher, validation helper, and response types
import { dispatchAsyncJob, requireNonEmpty, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO type
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Transition channel to bibleStatus=generating and enqueue async revision job
export async function reviseBibleCommand(
  invoker: Invoker,
  input: { id: string; text: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const missing = requireNonEmpty(input.text, "Revision comment text is required");
  if (missing) return missing;

  const updated = await invoker.call<ChannelDto>(
    "infrastructure",
    "channelRepo.setBibleGenerating",
    { id: input.id, timestamp: input.timestamp },
    ctx,
  );
  if (!updated.ok) return updated;

  const dispatched = await dispatchAsyncJob(invoker, "channels.job.reviseBible", input, ctx);
  if (!dispatched.ok) {
    await invoker.call("infrastructure", "channelRepo.markBibleFailed", {
      id: input.id,
      message: dispatched.error.message,
    }, ctx);
    return dispatched;
  }
  return updated;
}
