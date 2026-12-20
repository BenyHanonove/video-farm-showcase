// Shared invoker port, response helpers, and config types
import { ok, type Invoker, type LayerResponse, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Domain pitch types
import type { AcceptedPitchCandidate, PitchCandidate } from "@vf/pitches/domain/pitch.domain";

// Internal types
import type { UpstreamChannel } from "@vf/pitches/application/types/pitches.types";

// Background job: generate candidates, dedupe in domain, render concept thumbs, and save
export async function runGeneratePitchesJob(
  invoker: Invoker,
  input: { channelId: string; pitchIds: string[]; count: number; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ saved: number }>> {
  const channel = await invoker.call<UpstreamChannel>("infrastructure", "channelRead.get", { id: input.channelId }, ctx);
  if (!channel.ok) return channel;

  const existingTopics = await invoker.call<string[]>("infrastructure", "pitchRepo.listTopics", { channelId: input.channelId }, ctx);
  if (!existingTopics.ok) return existingTopics;

  const pitchModel = await invoker.call<ModelStepConfig>("infrastructure", "modelRead.resolveStep", { channelId: input.channelId, step: "pitch" }, ctx);
  if (!pitchModel.ok) return pitchModel;

  const imageModel = await invoker.call<ModelStepConfig>("infrastructure", "modelRead.resolveStep", { channelId: input.channelId, step: "image" }, ctx);
  if (!imageModel.ok) return imageModel;

  const generated = await invoker.call<{ candidates: PitchCandidate[] }>("infrastructure", "ai.generatePitches", {
    bible: channel.data.bible ?? {},
    existingTopics: existingTopics.data,
    count: input.count * 2,
    hint: input.hint,
    setting: pitchModel.data,
  }, ctx);
  if (!generated.ok) return generated;

  const deduped = await invoker.call<AcceptedPitchCandidate[]>("domain", "pitch.dedupe", {
    candidates: generated.data.candidates,
    existingTopicKeys: existingTopics.data,
    bannedTopics: channel.data.bible?.bannedTopics ?? [],
    count: input.count,
  }, ctx);
  if (!deduped.ok) return deduped;

  let saved = 0;
  for (let i = 0; i < input.pitchIds.length; i += 1) {
    const pitchId = input.pitchIds[i]!;
    const candidate = deduped.data[i];
    if (!candidate) {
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
      prompt: `${channel.data.bible?.artStyle?.basePrompt ?? ""} ${candidate.title}`.trim(),
      setting: imageModel.data,
    }, ctx);
    if (!thumb.ok) return thumb;

    const stored = await invoker.call("infrastructure", "pitchRepo.saveGenerated", {
      channelId: input.channelId,
      id: pitchId,
      title: candidate.title,
      brief: candidate.brief,
      topicKey: candidate.topicKey,
      conceptThumbKey: thumb.data.key,
    }, ctx);
    if (!stored.ok) return stored;
    saved += 1;
  }

  return ok({ saved });
}
