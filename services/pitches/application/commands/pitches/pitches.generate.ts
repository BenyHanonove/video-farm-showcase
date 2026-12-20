// Shared invoker port, async job dispatcher, and response helpers
import { dispatchAsyncJob, err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Internal types
import type { UpstreamChannel } from "@vf/pitches/application/types/pitches.types";

// Validate active channel, create generating placeholders, and dispatch async job
export async function generatePitchesCommand(
  invoker: Invoker,
  input: { channelId: string; count: number; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ ids: string[] }>> {
  const count = Math.floor(Number(input.count));
  if (!Number.isFinite(count) || count < 1 || count > 10) {
    return err("Validation", "count must be an integer between 1 and 10");
  }
  if (input.hint !== undefined) {
    if (typeof input.hint !== "string" || input.hint.trim().length > 2000) {
      return err("Validation", "hint must be a string of at most 2000 characters");
    }
  }

  const channel = await invoker.call<UpstreamChannel>("infrastructure", "channelRead.get", { id: input.channelId }, ctx);
  if (!channel.ok) return channel;
  if (channel.data.status !== "active") {
    return err("Policy", "Channel must be active before generating pitches");
  }

  const ids = await invoker.call<string[]>("infrastructure", "pitchRepo.createPlaceholders", {
    channelId: input.channelId,
    count,
  }, ctx);
  if (!ids.ok) return ids;

  const dispatched = await dispatchAsyncJob(
    invoker,
    "pitches.job.generate",
    { channelId: input.channelId, pitchIds: ids.data, count, hint: input.hint },
    ctx,
  );
  if (!dispatched.ok) {
    for (const pitchId of ids.data) {
      await invoker.call("infrastructure", "pitchRepo.markFailed", {
        channelId: input.channelId,
        id: pitchId,
        step: "dispatch",
        message: dispatched.error.message,
      }, ctx);
    }
    return dispatched;
  }

  return ok({ ids: ids.data });
}
