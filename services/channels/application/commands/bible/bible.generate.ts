// Shared invoker port, async job dispatcher, error helper, and response types
import { dispatchAsyncJob, err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO type
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Transition channel to bibleStatus=generating and enqueue async generation job
export async function generateBibleCommand(
  invoker: Invoker,
  input: { id: string; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  if (input.hint !== undefined) {
    if (typeof input.hint !== "string" || input.hint.trim().length > 2000) {
      return err("Validation", "hint must be a string of at most 2000 characters");
    }
  }

  const updated = await invoker.call<ChannelDto>("infrastructure", "channelRepo.setBibleGenerating", { id: input.id }, ctx);
  if (!updated.ok) return updated;

  const dispatched = await dispatchAsyncJob(invoker, "channels.job.generateBible", input, ctx);
  if (!dispatched.ok) {
    await invoker.call("infrastructure", "channelRepo.markBibleFailed", {
      id: input.id,
      message: dispatched.error.message,
    }, ctx);
    return dispatched;
  }
  return updated;
}
