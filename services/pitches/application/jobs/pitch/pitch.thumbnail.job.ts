// Shared invoker port, contracts and response helpers
import { ok, type ArtStyleContract, type ChannelContract, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch DTO type and the resolved job step
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import type { PitchStep } from "@vf/pitches/application/types/pitches.types";

// Background job: draw a new thumbnail and return the pitch to review (also when it fails)
export async function runThumbnailPitchJob(
  invoker: Invoker,
  input: { id: string; channelId: string; timestamp: number; note?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const fail = async (res: LayerResponse<never>): Promise<LayerResponse<PitchDto>> => {
    await invoker.call("infrastructure", "pitchRepo.revertRevising", { id: input.id, channelId: input.channelId, timestamp: input.timestamp }, ctx);
    return res;
  };

  const found = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id: input.id }, ctx);
  if (!found.ok) return fail(found);
  const pitch = found.data;
  // Idempotent replay: pitch already left revising state, or a newer request holds it
  if (pitch.status !== "revising" || pitch.timestamp !== input.timestamp) return ok(pitch);

  const channel = await invoker.call<ChannelContract>("infrastructure", "channelRead.get", { id: input.channelId }, ctx);
  if (!channel.ok) return fail(channel);
  const style = await invoker.call<ArtStyleContract>("infrastructure", "styleRead.get", { id: channel.data.artStyleId }, ctx);
  if (!style.ok) return fail(style);
  const step = await invoker.call<PitchStep>("infrastructure", "aiRead.resolveStep", { channelId: input.channelId, step: "image" }, ctx);
  if (!step.ok) return fail(step);

  const thumb = await invoker.call<{ key: string }>("infrastructure", "ai.generateConceptThumb", {
    channelId: input.channelId,
    pitchId: input.id,
    basePrompt: style.data.basePrompt,
    hook: pitch.brief?.hook ?? pitch.summary ?? pitch.title ?? "",
    words: pitch.thumbText,
    note: input.note,
    setting: step.data.setting,
  }, ctx);
  if (!thumb.ok) return fail(thumb);

  const saved = await invoker.call<PitchDto>("infrastructure", "pitchRepo.saveThumbnail", {
    channelId: input.channelId,
    id: input.id,
    conceptThumbKey: thumb.data.key,
    timestamp: input.timestamp,
  }, ctx);
  if (!saved.ok) return saved.error.type === "Conflict" ? ok(pitch) : fail(saved);
  return saved;
}
