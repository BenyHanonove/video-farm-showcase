// Shared invoker port, response helpers, and config types
import { ok, type Invoker, type LayerResponse, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Domain pitch types
import type { PitchBrief, PitchDto, PitchTexts } from "@vf/pitches/domain/pitch.domain";

// Internal types
import type { UpstreamChannel } from "@vf/pitches/application/types/pitches.types";

// Background job: revise pitch title/brief/thumbnail and return to pending_review (revert revising on failure)
export async function runRevisePitchJob(
  invoker: Invoker,
  input: { id: string; channelId: string; timestamp: number; text: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const fail = async <T>(res: LayerResponse<T>): Promise<LayerResponse<PitchDto>> => {
    if (!res.ok) {
      await invoker.call("infrastructure", "pitchRepo.revertRevising", {
        id: input.id,
        channelId: input.channelId,
        timestamp: input.timestamp,
      }, ctx);
      return res;
    }
    return res as object as LayerResponse<PitchDto>;
  };

  const pitch = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id: input.id }, ctx);
  if (!pitch.ok) return fail(pitch);
  // Idempotent replay: pitch already left revising state, or a newer request holds it
  if (pitch.data.status !== "revising" || pitch.data.timestamp !== input.timestamp) return ok(pitch.data);

  const setting = await invoker.call<ModelStepConfig>("infrastructure", "modelRead.resolveStep", { channelId: input.channelId, step: "revision" }, ctx);
  if (!setting.ok) return fail(setting);

  // The channel bible carries the title and hook rules the revision must keep
  const channel = await invoker.call<UpstreamChannel>("infrastructure", "channelRead.get", { id: input.channelId }, ctx);
  if (!channel.ok) return fail(channel);

  const revised = await invoker.call<{ title: string; brief: PitchBrief } & PitchTexts>("infrastructure", "ai.revisePitch", {
    title: pitch.data.title ?? "",
    brief: pitch.data.brief ?? { hook: "", story: "", angle: "", ending: "" },
    summary: pitch.data.summary,
    productionPrompt: pitch.data.productionPrompt,
    comment: input.text,
    bible: channel.data.bible ?? {},
    setting: setting.data,
  }, ctx);
  if (!revised.ok) return fail(revised);

  const imageModel = await invoker.call<ModelStepConfig>("infrastructure", "modelRead.resolveStep", { channelId: input.channelId, step: "image" }, ctx);
  if (!imageModel.ok) return fail(imageModel);

  const nextRev = pitch.data.revision + 1;
  const thumb = await invoker.call<{ key: string }>("infrastructure", "ai.generateConceptThumb", {
    channelId: input.channelId,
    pitchId: input.id,
    revision: nextRev,
    basePrompt: channel.data.bible?.artStyle?.basePrompt,
    hook: revised.data.brief.hook,
    words: revised.data.thumbText,
    setting: imageModel.data,
  }, ctx);
  if (!thumb.ok) return fail(thumb);

  const saved = await invoker.call<PitchDto>("infrastructure", "pitchRepo.saveRevision", {
    channelId: input.channelId,
    id: input.id,
    revision: nextRev,
    title: revised.data.title,
    brief: revised.data.brief,
    conceptThumbKey: thumb.data.key,
    timestamp: input.timestamp,
    summary: revised.data.summary,
    productionPrompt: revised.data.productionPrompt,
    thumbText: revised.data.thumbText,
    comment: input.text,
  }, ctx);
  if (!saved.ok) {
    if (saved.error.type === "Conflict") return ok(pitch.data);
    return fail(saved);
  }
  return saved;
}
