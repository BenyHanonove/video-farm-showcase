// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { CostEntry, RawScene, VideoDto } from "@vf/production/domain/video";

export interface BuildInput {
  channelId: string;
  videoId: string;
  pitchId: string;
  resumeFrom?: string;
}

// Idempotently create a queued Video item and start the build state machine once
export async function startBuildUseCase(
  invoker: Invoker,
  input: { channelId: string; pitchId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ started: boolean; videoId: string }>> {
  const created = await invoker.call<{ created: boolean; attempt?: number }>("infrastructure", "videoRepo.createQueued", input, ctx);
  if (!created.ok) return created;
  if (!created.data.created) return ok({ started: false, videoId: input.pitchId });

  const attempt = created.data.attempt ?? 1;
  const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
    channelId: input.channelId,
    videoId: input.pitchId,
    pitchId: input.pitchId,
    ownerId: ctx.ownerId,
    attempt,
  }, ctx);
  if (!started.ok) {
    await invoker.call("infrastructure", "videoRepo.markQueuedFailed", {
      channelId: input.channelId,
      id: input.pitchId,
      reason: started.error.message,
    }, ctx);
    return started;
  }

  await invoker.call("infrastructure", "videoRepo.setExecutionArn", {
    channelId: input.channelId,
    id: input.pitchId,
    executionArn: started.data.executionArn,
  }, ctx);

  return ok({ started: true, videoId: input.pitchId });
}

// List videos with computed totals
export async function listVideosUseCase(
  invoker: Invoker,
  input: { channelId?: string; status?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto[]>> {
  return invoker.call<VideoDto[]>("infrastructure", "videoRepo.list", input, ctx);
}

// Get single video with presigned package URLs
export async function getVideoUseCase(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  return invoker.call<VideoDto>("infrastructure", "videoRepo.getById", input, ctx);
}

const RESUMABLE_STEPS = new Set([
  "research",
  "script",
  "planScenes",
  "assets",
  "finalize",
  "manifest",
  "render",
]);

// Retry a failed video build from its failed step when resumable, otherwise from LoadContext
export async function retryVideoUseCase(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ restarted: boolean }>> {
  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", input, ctx);
  if (!video.ok) return video;
  if (video.data.status !== "failed") {
    return err("Conflict", `Only failed videos can be retried (status is "${video.data.status}")`);
  }

  const nextAttempt = (video.data.attempt ?? 1) + 1;
  const failedStep = video.data.failure?.step;
  const resumeFrom = failedStep && RESUMABLE_STEPS.has(failedStep) ? failedStep : undefined;
  const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
    channelId: video.data.channelId,
    videoId: video.data.id,
    pitchId: video.data.pitchId,
    ownerId: ctx.ownerId,
    attempt: nextAttempt,
    ...(resumeFrom ? { resumeFrom } : {}),
  }, ctx);
  if (!started.ok) return started;

  await invoker.call("infrastructure", "videoRepo.setQueuedForRetry", {
    channelId: video.data.channelId,
    id: video.data.id,
    executionArn: started.data.executionArn,
    attempt: nextAttempt,
  }, ctx);

  return ok({ restarted: true });
}

// Compute aggregated cost summary across matching videos
export async function getCostsUseCase(
  invoker: Invoker,
  input: { channelId?: string; from?: string; to?: string },
  ctx: RequestContext,
): Promise<LayerResponse<unknown>> {
  const entries = await invoker.call<{ entries: CostEntry[] }>("infrastructure", "videoRepo.listCostEntries", input, ctx);
  if (!entries.ok) return entries;
  return invoker.call("domain", "cost.compute", { entries: entries.data.entries }, ctx);
}

// Read current render queue depth and running worker fleet status
export async function getFleetUseCase(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<unknown>> {
  return invoker.call("infrastructure", "fleet.status", {}, ctx);
}

// Marker identifying stub render output that must never be approved for publication
export const STUB_MARKER = "VF_RENDER_STUB_MP4";

function containsStubMarker(video: VideoDto & { renderArtifact?: unknown; manifest?: unknown }): boolean {
  const candidates = [
    video.manifestKey,
    video.package?.videoKey,
    video.package?.videoUrl,
    video.renderArtifact,
    video.manifest,
    video.steps?.render,
  ];
  return candidates.some((candidate) => candidate !== undefined && JSON.stringify(candidate).includes(STUB_MARKER));
}

// Approve an awaiting_approval video and publish video.approved
export async function approveVideoUseCase(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const existing = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.id }, ctx);
  if (!existing.ok) return existing;
  if (containsStubMarker(existing.data)) {
    return err("Conflict", "video contains stub render output");
  }
  const approved = await invoker.call<VideoDto>("infrastructure", "videoRepo.approve", input, ctx);
  if (!approved.ok) return approved;
  await invoker.call("infrastructure", "events.publish", {
    detailType: "video.approved",
    detail: { channelId: approved.data.channelId, videoId: approved.data.id, ownerId: ctx.ownerId },
  }, ctx);
  return approved;
}

// Request changes (metadata/thumbnail revise inline; rebuild restarts workflow)
export async function requestChangesUseCase(
  invoker: Invoker,
  input: { id: string; text: string; scope: "metadata" | "thumbnail" | "rebuild"; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  if (!input.text || input.text.trim().length === 0) {
    return err("Validation", "Change request text is required");
  }
  if (!["metadata", "thumbnail", "rebuild"].includes(input.scope)) {
    return err("Validation", "scope must be metadata, thumbnail, or rebuild");
  }
  const updated = await invoker.call<VideoDto>("infrastructure", "videoRepo.addComment", input, ctx);
  if (!updated.ok) return updated;

  if (input.scope === "rebuild") {
    const nextAttempt = (updated.data.attempt ?? 1) + 1;
    const started = await invoker.call<{ executionArn: string }>("infrastructure", "workflow.start", {
      channelId: updated.data.channelId,
      videoId: updated.data.id,
      pitchId: updated.data.pitchId,
      ownerId: ctx.ownerId,
      attempt: nextAttempt,
      resumeFrom: "script",
    }, ctx);
    if (!started.ok) return started;

    await invoker.call("infrastructure", "videoRepo.setQueuedForRetry", {
      channelId: updated.data.channelId,
      id: updated.data.id,
      executionArn: started.data.executionArn,
      attempt: nextAttempt,
    }, ctx);
    return updated;
  }

  await invoker.call("infrastructure", "build.finalize", {
    channelId: updated.data.channelId,
    videoId: updated.data.id,
  }, ctx);
  await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: updated.data.channelId,
    id: updated.data.id,
    status: "awaiting_approval",
  }, ctx);
  return invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: updated.data.id }, ctx);
}

// Reject a video (terminal)
export async function rejectVideoUseCase(
  invoker: Invoker,
  input: { id: string; timestamp: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  return invoker.call<VideoDto>("infrastructure", "videoRepo.reject", input, ctx);
}

// Mark an approved video as published on YouTube and publish video.published
export async function markPublishedUseCase(
  invoker: Invoker,
  input: { id: string; youtubeVideoId: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  if (!input.youtubeVideoId || input.youtubeVideoId.trim().length === 0) {
    return err("Validation", "youtubeVideoId is required");
  }
  const published = await invoker.call<VideoDto>("infrastructure", "videoRepo.markPublished", input, ctx);
  if (!published.ok) return published;
  await invoker.call("infrastructure", "events.publish", {
    detailType: "video.published",
    detail: {
      channelId: published.data.channelId,
      videoId: published.data.id,
      youtubeVideoId: published.data.youtubeVideoId,
      ownerId: ctx.ownerId,
    },
  }, ctx);
  return published;
}

// Step 1: validate channel is active and bible approved
export async function stepLoadContext(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const ch = await invoker.call<{ status: string; bibleStatus: string }>("infrastructure", "build.loadContext", input, ctx);
  if (!ch.ok) return ch;
  if (ch.data.status !== "active" || ch.data.bibleStatus !== "approved") {
    return err("Policy", "Channel must be active with an approved bible");
  }
  await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "preparing",
  }, ctx);
  return ok(input);
}

// Step 2: research notes
export async function stepResearch(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call("infrastructure", "build.research", input, ctx);
  if (!res.ok) return res;
  return ok(input);
}

// Step 3: script generation + domain validation
export async function stepScript(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call<{ hook: string; body: string; bannedTopics: string[] }>("infrastructure", "build.script", input, ctx);
  if (!res.ok) return res;
  await invoker.call("domain", "video.validateScript", {
    hook: res.data.hook,
    body: res.data.body,
    bannedTopics: res.data.bannedTopics,
    minWords: 10,
    maxWords: 5000,
  }, ctx);
  return ok(input);
}

// Step 4: plan scenes + domain prompt assembly
export async function stepPlanScenes(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const raw = await invoker.call<{ rawScenes: RawScene[]; basePrompt: string; motifSnippets: string[]; negativePrompt: string }>(
    "infrastructure",
    "build.planScenesDraft",
    input,
    ctx,
  );
  if (!raw.ok) return raw;
  const planned = await invoker.call<RawScene[]>("domain", "video.planScenes", raw.data, ctx);
  if (!planned.ok) return planned;
  const saved = await invoker.call("infrastructure", "build.saveScenes", { ...input, scenes: planned.data }, ctx);
  if (!saved.ok) return saved;
  return ok(input);
}

// Step 5: generate scene images and narration audio
export async function stepAssets(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call("infrastructure", "build.generateAssets", input, ctx);
  if (!res.ok) return res;
  return ok(input);
}

// Step 6: finalize metadata + thumbnail
export async function stepFinalize(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call("infrastructure", "build.finalize", input, ctx);
  if (!res.ok) return res;
  return ok(input);
}

// Step 7: build render manifest with summed audio durations
export async function stepBuildManifest(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const info = await invoker.call<{ scenes: Array<{ no: number; imageKey: string; audioKey: string; durationSec: number; overlayText: string }> }>(
    "infrastructure",
    "build.loadManifestInputs",
    input,
    ctx,
  );
  if (!info.ok) return info;
  const manifest = await invoker.call("domain", "video.buildManifest", {
    videoId: input.videoId,
    channelId: input.channelId,
    scenes: info.data.scenes,
  }, ctx);
  if (!manifest.ok) return manifest;
  const saved = await invoker.call("infrastructure", "build.saveManifest", { ...input, manifest: manifest.data }, ctx);
  if (!saved.ok) return saved;
  return ok(input);
}

// Step 8a: create queued RenderJob item before Step Functions sends SQS waitForTaskToken message
export async function stepEnqueueRender(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call<{ jobId: string; manifestKey: string }>(
    "infrastructure",
    "build.enqueueRender",
    input,
    ctx,
  );
  if (!res.ok) return res;
  return ok(res.data);
}

// Step 9: mark awaiting_approval and publish video.package.ready
export async function stepMarkReady(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const res = await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "awaiting_approval",
  }, ctx);
  if (!res.ok) return res;
  await invoker.call("infrastructure", "events.publish", {
    detailType: "video.package.ready",
    detail: { channelId: input.channelId, videoId: input.videoId },
  }, ctx);
  return ok(input);
}

const MAX_FAILURE_MESSAGE_LENGTH = 1000;

// Extract only errorMessage from JSON Cause if possible, strip stack frames, and truncate
function sanitizeFailureMessage(raw?: string): string {
  if (!raw || raw.trim().length === 0) return "Build workflow failed";
  let text = raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      text =
        typeof record.errorMessage === "string" && record.errorMessage.trim().length > 0
          ? record.errorMessage
          : "Build workflow failed";
    }
  } catch {
    // Non-JSON message; continue to strip stack frames and truncate
  }
  const withoutStack = text.replace(/\r?\n\s*at\s+[\s\S]*$/m, "").trim();
  const message = withoutStack.length > 0 ? withoutStack : "Build workflow failed";
  return message.slice(0, MAX_FAILURE_MESSAGE_LENGTH);
}

// Catch-all failure step: record failure and publish video.failed
export async function stepMarkFailed(
  invoker: Invoker,
  input: BuildInput & { step?: string; message?: string },
  ctx: RequestContext,
) {
  const step = input.step ?? "unknown";
  const message = sanitizeFailureMessage(input.message);
  const res = await invoker.call("infrastructure", "videoRepo.markFailed", {
    channelId: input.channelId,
    id: input.videoId,
    step,
    message,
  }, ctx);
  if (!res.ok) return res;
  await invoker.call("infrastructure", "events.publish", {
    detailType: "video.failed",
    detail: { channelId: input.channelId, videoId: input.videoId, step, message },
  }, ctx);
  return ok({ failed: true });
}
