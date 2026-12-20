// Shared invoker port, async job dispatcher, error helper, and response types
import { dispatchAsyncJob, err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO type
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Transition channel to bibleStatus=generating and enqueue async revision job
export async function reviseBibleCommand(
  invoker: Invoker,
  input: { id: string; text: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  if (typeof input.text !== "string") {
    return err("Validation", "text must be a string");
  }
  const trimmedText = input.text.trim();
  if (trimmedText.length === 0 || trimmedText.length > 2000) {
    return err("Validation", "Revision comment text must be between 1 and 2000 characters");
  }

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
