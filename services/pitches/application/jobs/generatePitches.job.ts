// Shared invoker port, contracts and response helpers
import { ok, type ArtStyleContract, type ChannelContract, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch types
import type { AcceptedPitchCandidate, PitchCandidate } from "@vf/pitches/domain/pitch.domain";

// Internal types
import type { PitchStep } from "@vf/pitches/application/types/pitches.types";

// Background job: generate candidates, dedupe in domain, render concept thumbs, and save
export async function runGeneratePitchesJob(
  invoker: Invoker,
  input: { channelId: string; pitchIds: string[]; count: number; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ saved: number }>> {
  // Replay guard: a retried job must not pay again for pitches that already left "generating"
  const pitchIds: string[] = [];
  for (const id of input.pitchIds) {
    const found = await invoker.call<{ status: string }>("infrastructure", "pitchRepo.getById", { id }, ctx);
    if (!found.ok || found.data.status === "generating") pitchIds.push(id);
  }
  if (pitchIds.length === 0) return ok({ saved: 0 });
  const remaining = new Set(pitchIds);

  const failRemaining = async <T>(step: string, res: LayerResponse<T>): Promise<LayerResponse<{ saved: number }>> => {
    if (!res.ok) {
      for (const pitchId of remaining) {
        await invoker.call("infrastructure", "pitchRepo.markFailed", {
          channelId: input.channelId,
          id: pitchId,
          step,
          message: res.error.message,
        }, ctx);
      }
      return res;
    }
    return ok({ saved: 0 });
  };

  const channel = await invoker.call<ChannelContract>("infrastructure", "channelRead.get", { id: input.channelId }, ctx);
  if (!channel.ok) return failRemaining("channelRead.get", channel);

  const style = await invoker.call<ArtStyleContract>("infrastructure", "styleRead.get", { id: channel.data.artStyleId }, ctx);
  if (!style.ok) return failRemaining("styleRead.get", style);

  const existingTopics = await invoker.call<string[]>("infrastructure", "pitchRepo.listTopics", { channelId: input.channelId }, ctx);
  if (!existingTopics.ok) return failRemaining("pitchRepo.listTopics", existingTopics);

  const pitchModel = await invoker.call<PitchStep>("infrastructure", "aiRead.resolveStep", { channelId: input.channelId, step: "pitch", promptKey: "pitch" }, ctx);
  if (!pitchModel.ok) return failRemaining("aiRead.resolveStep", pitchModel);

  const imageModel = await invoker.call<PitchStep>("infrastructure", "aiRead.resolveStep", { channelId: input.channelId, step: "image" }, ctx);
  if (!imageModel.ok) return failRemaining("aiRead.resolveStep", imageModel);

  const generated = await invoker.call<{ candidates: PitchCandidate[] }>("infrastructure", "ai.generatePitches", {
    bible: channel.data.bible ?? {},
    existingTopics: existingTopics.data,
    count: input.count * 2,
    hint: input.hint,
    ...pitchModel.data,
  }, ctx);
  if (!generated.ok) return failRemaining("ai.generatePitches", generated);

  const deduped = await invoker.call<AcceptedPitchCandidate[]>("domain", "pitch.dedupe", {
    candidates: generated.data.candidates,
    existingTopicKeys: existingTopics.data,
    bannedTopics: channel.data.bible?.bannedTopics ?? [],
    count: input.count,
  }, ctx);
  if (!deduped.ok) return failRemaining("pitch.dedupe", deduped);

  let saved = 0;
  for (let i = 0; i < pitchIds.length; i += 1) {
    const pitchId = pitchIds[i]!;
    const candidate = deduped.data[i];
    if (!candidate) {
      remaining.delete(pitchId);
      await invoker.call("infrastructure", "pitchRepo.markFailed", {
        channelId: input.channelId,
        id: pitchId,
        step: "dedupe",
        message: "Insufficient unique pitch candidates survived dedupe",
      }, ctx);
      continue;
    }

    const thumb = await invoker.call<{ key: string }>("infrastructure", "ai.generateConceptThumb", {
      channelId: input.channelId,
      pitchId,
      revision: 1,
      basePrompt: style.data.basePrompt,
      hook: candidate.brief.hook,
      words: candidate.thumbText,
      setting: imageModel.data.setting,
    }, ctx);
    if (!thumb.ok) return failRemaining("ai.generateConceptThumb", thumb);

    const stored = await invoker.call("infrastructure", "pitchRepo.saveGenerated", {
      channelId: input.channelId,
      id: pitchId,
      title: candidate.title,
      brief: candidate.brief,
      topicKey: candidate.topicKey,
      conceptThumbKey: thumb.data.key,
      summary: candidate.summary,
      productionPrompt: candidate.productionPrompt,
      thumbText: candidate.thumbText,
    }, ctx);
    if (!stored.ok) {
      // Idempotent replay: placeholder already transitioned out of generating
      if (stored.error.type === "Conflict") {
        remaining.delete(pitchId);
        saved += 1;
        continue;
      }
      return failRemaining("pitchRepo.saveGenerated", stored);
    }
    remaining.delete(pitchId);
    saved += 1;
  }

  return ok({ saved });
}
