// Shared response helper
import { ok, type Visuals } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain rules exposed over Lambda invoke
import {
  buildManifest,
  canTransitionVideo,
  computeCostSummary,
  planScenes,
  validateScript,
  type CostEntry,
  type ManifestSceneInput,
  type RawScene,
  type VideoStatus,
} from "@vf/production/domain/video.domain";

// Composition root for vf-[dev-]production-domain (no AWS permissions)
export const handler = createLayerHandler({
  "video.canTransition": async (payload) => {
    const p = payload as { from: VideoStatus; to: VideoStatus };
    return ok({ allowed: canTransitionVideo(p.from, p.to) });
  },
  "video.validateScript": async (payload) =>
    ok(validateScript(payload as { hook: string; body: string; bannedTopics: string[]; minWords: number; maxWords: number })),
  "video.planScenes": async (payload) =>
    planScenes(payload as { rawScenes: RawScene[]; visuals?: Visuals; basePrompt: string; motifSnippets: string[]; negativePrompt: string }),
  "video.buildManifest": async (payload) =>
    ok(buildManifest(payload as { videoId: string; channelId: string; scenes: ManifestSceneInput[] })),
  "cost.compute": async (payload) => ok(computeCostSummary((payload as { entries: CostEntry[] }).entries ?? [])),
});
