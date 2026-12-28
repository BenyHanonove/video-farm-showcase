// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step handlers
import { stepArchive } from "@vf/production/application/steps/archive.step";
import { stepAwaitScript } from "@vf/production/application/steps/awaitScript.step";
import { stepBuildManifest } from "@vf/production/application/steps/buildManifest.step";
import { stepEnqueueRender } from "@vf/production/application/steps/enqueueRender.step";
import { stepFinalize } from "@vf/production/application/steps/finalize.step";
import { stepListScenes } from "@vf/production/application/steps/listScenes.step";
import { stepLoadContext } from "@vf/production/application/steps/loadContext.step";
import { stepMarkFailed } from "@vf/production/application/steps/markFailed.step";
import { stepMarkReady } from "@vf/production/application/steps/markReady.step";
import { stepPlanScenes } from "@vf/production/application/steps/planScenes.step";
import { stepResearch } from "@vf/production/application/steps/research.step";
import { stepSceneAssets } from "@vf/production/application/steps/sceneAssets.step";
import { stepScript } from "@vf/production/application/steps/script.step";

// Register all production Step Functions task handlers
export function productionSteps(invoker: Invoker): LayerRegistry {
  return {
    "production.step.loadContext": (payload, ctx) => stepLoadContext(invoker, payload as BuildInput, ctx),
    "production.step.research": (payload, ctx) => stepResearch(invoker, payload as BuildInput, ctx),
    "production.step.script": (payload, ctx) => stepScript(invoker, payload as BuildInput, ctx),
    "production.step.planScenes": (payload, ctx) => stepPlanScenes(invoker, payload as BuildInput, ctx),
    "production.step.awaitScript": (payload, ctx) => stepAwaitScript(invoker, payload as BuildInput, ctx),
    "production.step.listScenes": (payload, ctx) => stepListScenes(invoker, payload as BuildInput, ctx),
    "production.step.sceneAssets": (payload, ctx) =>
      stepSceneAssets(invoker, payload as BuildInput & { no: number }, ctx),
    "production.step.finalize": (payload, ctx) => stepFinalize(invoker, payload as BuildInput, ctx),
    "production.step.buildManifest": (payload, ctx) => stepBuildManifest(invoker, payload as BuildInput, ctx),
    "production.step.enqueueRender": (payload, ctx) => stepEnqueueRender(invoker, payload as BuildInput, ctx),
    "production.step.markReady": (payload, ctx) => stepMarkReady(invoker, payload as BuildInput, ctx),
    "production.step.archive": (payload, ctx) => stepArchive(invoker, payload as BuildInput, ctx),
    "production.step.markFailed": (payload, ctx) =>
      stepMarkFailed(invoker, payload as BuildInput & { step?: string; message?: string }, ctx),
  };
}
