// Shared invoker port, response helpers, and config types
import { err, ok, type Invoker, type LayerResponse, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Domain pitch types
import type {
  AcceptedPitchCandidate,
  PitchBrief,
  PitchCandidate,
  PitchDto,
} from "@vf/pitches/domain/pitch";

interface UpstreamChannel {
  id: string;
  status: string;
  bible?: {
    tone?: string;
    bannedTopics?: string[];
    artStyle?: { basePrompt?: string };
  };
}

// Validate active channel, create generating placeholders, and dispatch async job
export async function generatePitchesUseCase(
  invoker: Invoker,
  input: { channelId: string; count: number; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ ids: string[] }>> {
  const count = Math.floor(Number(input.count));
  if (!Number.isFinite(count) || count < 1 || count > 10) {
    return err("Validation", "count must be an integer between 1 and 10");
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

  const dispatched = await invoker.call("infrastructure", "jobs.dispatch", {
    op: "pitches.job.generate",
    payload: { channelId: input.channelId, pitchIds: ids.data, count, hint: input.hint },
    ctx,
  }, ctx);
  if (!dispatched.ok) return dispatched;

  return ok({ ids: ids.data });
}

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

// List pitches filtered by status (default pending_review) and optional channelId
export async function listPitchesUseCase(
  invoker: Invoker,
  input: { status?: string; channelId?: string; limit?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto[]>> {
  return invoker.call<PitchDto[]>("infrastructure", "pitchRepo.list", {
    status: input.status || "pending_review",
    channelId: input.channelId,
    limit: input.limit,
  }, ctx);
}

// Get a single pitch by id
export async function getPitchUseCase(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", input, ctx);
}

// Transition pending_review -> revising and dispatch async revision job
export async function commentPitchUseCase(
  invoker: Invoker,
  input: { id: string; text: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  if (!input.text || input.text.trim().length === 0) {
    return err("Validation", "Comment text is required");
  }
  const updated = await invoker.call<PitchDto>("infrastructure", "pitchRepo.setRevising", input, ctx);
  if (!updated.ok) return updated;

  const dispatched = await invoker.call("infrastructure", "jobs.dispatch", {
    op: "pitches.job.revise",
    payload: { id: input.id, channelId: updated.data.channelId, text: input.text },
    ctx,
  }, ctx);
  if (!dispatched.ok) return dispatched;

  return updated;
}

// Background job: revise pitch title/brief/thumbnail and return to pending_review
export async function runRevisePitchJob(
  invoker: Invoker,
  input: { id: string; channelId: string; text: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const pitch = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id: input.id }, ctx);
  if (!pitch.ok) return pitch;

  const setting = await invoker.call<ModelStepConfig>("infrastructure", "modelRead.resolveStep", { channelId: input.channelId, step: "revision" }, ctx);
  if (!setting.ok) return setting;

  const revised = await invoker.call<{ title: string; brief: PitchBrief }>("infrastructure", "ai.revisePitch", {
    title: pitch.data.title ?? "",
    brief: pitch.data.brief ?? { hook: "", story: "", angle: "", ending: "" },
    comment: input.text,
    setting: setting.data,
  }, ctx);
  if (!revised.ok) return revised;

  const imageModel = await invoker.call<ModelStepConfig>("infrastructure", "modelRead.resolveStep", { channelId: input.channelId, step: "image" }, ctx);
  if (!imageModel.ok) return imageModel;

  const nextRev = pitch.data.revision + 1;
  const thumb = await invoker.call<{ key: string }>("infrastructure", "ai.generateConceptThumb", {
    channelId: input.channelId,
    pitchId: input.id,
    revision: nextRev,
    prompt: revised.data.title,
    setting: imageModel.data,
  }, ctx);
  if (!thumb.ok) return thumb;

  return invoker.call<PitchDto>("infrastructure", "pitchRepo.saveRevision", {
    channelId: input.channelId,
    id: input.id,
    revision: nextRev,
    title: revised.data.title,
    brief: revised.data.brief,
    conceptThumbKey: thumb.data.key,
    comment: input.text,
  }, ctx);
}

// Approve a pending_review pitch and publish pitch.approved
export async function approvePitchUseCase(
  invoker: Invoker,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const approved = await invoker.call<PitchDto>("infrastructure", "pitchRepo.approve", input, ctx);
  if (!approved.ok) return approved;

  await invoker.call("infrastructure", "events.publish", {
    detailType: "pitch.approved",
    detail: {
      channelId: approved.data.channelId,
      pitchId: approved.data.id,
      revision: approved.data.revision,
      ownerId: ctx.ownerId,
    },
  }, ctx);

  return approved;
}

// Reject a pitch while preserving topicKey in the dedupe history
export async function rejectPitchUseCase(
  invoker: Invoker,
  input: { id: string; timestamp?: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.reject", input, ctx);
}

// Apply approve/reject/comment decisions independently and report per-id outcomes
export async function batchPitchesUseCase(
  invoker: Invoker,
  input: { approve?: string[]; reject?: string[]; comments?: Record<string, string> },
  ctx: RequestContext,
): Promise<LayerResponse<Record<string, { ok: boolean; status?: string; error?: string }>>> {
  const results: Record<string, { ok: boolean; status?: string; error?: string }> = {};

  for (const id of input.approve ?? []) {
    const r = await approvePitchUseCase(invoker, { id }, ctx);
    results[id] = r.ok ? { ok: true, status: "approved" } : { ok: false, error: r.error.message };
  }
  for (const id of input.reject ?? []) {
    const r = await rejectPitchUseCase(invoker, { id }, ctx);
    results[id] = r.ok ? { ok: true, status: "rejected" } : { ok: false, error: r.error.message };
  }
  for (const [id, text] of Object.entries(input.comments ?? {})) {
    const r = await commentPitchUseCase(invoker, { id, text, timestamp: 0 }, ctx);
    results[id] = r.ok ? { ok: true, status: "revising" } : { ok: false, error: r.error.message };
  }

  return ok(results);
}
