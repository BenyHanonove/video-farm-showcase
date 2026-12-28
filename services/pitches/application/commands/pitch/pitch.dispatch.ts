// Shared invoker port, async job dispatcher, error helper, and response types
import { dispatchAsyncJob, err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch DTO type and upstream channel shape
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import type { UpstreamChannel } from "@vf/pitches/application/types/pitches.types";

// Paid work needs an active channel with an approved bible
export async function requireActiveChannel(
  invoker: Invoker,
  channelId: string,
  ctx: RequestContext,
): Promise<LayerResponse<UpstreamChannel>> {
  const channel = await invoker.call<UpstreamChannel>("infrastructure", "channelRead.get", { id: channelId }, ctx);
  if (channel.ok && (channel.data.status !== "active" || channel.data.bibleStatus !== "approved")) {
    return err("Policy", "Channel must be active with an approved bible");
  }
  return channel;
}

// Move a pitch to revising and start paid work on it; the status refuses a second start while one runs
export async function dispatchPitchJob(
  invoker: Invoker,
  input: { id: string; timestamp?: number },
  op: string,
  payload: { text?: string; note?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const pitch = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id: input.id }, ctx);
  if (!pitch.ok) return pitch;
  const channel = await requireActiveChannel(invoker, pitch.data.channelId, ctx);
  if (!channel.ok) return channel;

  const updated = await invoker.call<PitchDto>("infrastructure", "pitchRepo.setRevising", { id: input.id, timestamp: input.timestamp }, ctx);
  if (!updated.ok) return updated;

  // The timestamp of this start ties the job to it: a late retry must not act on a newer request
  const { channelId, timestamp } = updated.data;
  const dispatched = await dispatchAsyncJob(invoker, op, { id: input.id, channelId, timestamp, ...payload }, ctx);
  if (!dispatched.ok) {
    await invoker.call("infrastructure", "pitchRepo.revertRevising", { id: input.id, channelId, timestamp }, ctx);
    return dispatched;
  }
  return updated;
}
