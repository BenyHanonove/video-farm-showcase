// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/videos/application/types/videos.types";

// Step handlers
import { stepArchive } from "@vf/videos/application/steps/archive.step";
import { stepAwaitScript } from "@vf/videos/application/steps/awaitScript.step";
import { stepBuildManifest } from "@vf/videos/application/steps/buildManifest.step";
import { stepEnqueueRender } from "@vf/videos/application/steps/enqueueRender.step";
import { stepFinalize } from "@vf/videos/application/steps/finalize.step";
import { stepListScenes } from "@vf/videos/application/steps/listScenes.step";
import { stepLoadContext } from "@vf/videos/application/steps/loadContext.step";
import { stepMarkFailed } from "@vf/videos/application/steps/markFailed.step";
import { stepMarkReady } from "@vf/videos/application/steps/markReady.step";
import { stepPlanScenes } from "@vf/videos/application/steps/planScenes.step";
import { stepResearch } from "@vf/videos/application/steps/research.step";
import { stepSceneAssets } from "@vf/videos/application/steps/sceneAssets.step";
import { stepScript } from "@vf/videos/application/steps/script.step";

// Register all production Step Functions task handlers
export function productionSteps(invoker: Invoker): LayerRegistry {
  return {
    "videos.step.loadContext": (payload, ctx) => stepLoadContext(invoker, payload as BuildInput, ctx),
    "videos.step.research": (payload, ctx) => stepResearch(invoker, payload as BuildInput, ctx),
    "videos.step.script": (payload, ctx) => stepScript(invoker, payload as BuildInput, ctx),
    "videos.step.planScenes": (payload, ctx) => stepPlanScenes(invoker, payload as BuildInput, ctx),
    "videos.step.awaitScript": (payload, ctx) => stepAwaitScript(invoker, payload as BuildInput, ctx),
    "videos.step.listScenes": (payload, ctx) => stepListScenes(invoker, payload as BuildInput, ctx),
    "videos.step.sceneAssets": (payload, ctx) =>
      stepSceneAssets(invoker, payload as BuildInput & { no: number }, ctx),
    "videos.step.finalize": (payload, ctx) => stepFinalize(invoker, payload as BuildInput, ctx),
    "videos.step.buildManifest": (payload, ctx) => stepBuildManifest(invoker, payload as BuildInput, ctx),
    "videos.step.enqueueRender": (payload, ctx) => stepEnqueueRender(invoker, payload as BuildInput, ctx),
    "videos.step.markReady": (payload, ctx) => stepMarkReady(invoker, payload as BuildInput, ctx),
    "videos.step.archive": (payload, ctx) => stepArchive(invoker, payload as BuildInput, ctx),
    "videos.step.markFailed": (payload, ctx) =>
      stepMarkFailed(invoker, payload as BuildInput & { step?: string; message?: string }, ctx),
  };
}
