// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step handlers
import { stepAssets } from "@vf/production/application/steps/assets.step";
import { stepBuildManifest } from "@vf/production/application/steps/buildManifest.step";
import { stepEnqueueRender } from "@vf/production/application/steps/enqueueRender.step";
import { stepFinalize } from "@vf/production/application/steps/finalize.step";
import { stepLoadContext } from "@vf/production/application/steps/loadContext.step";
import { stepMarkFailed } from "@vf/production/application/steps/markFailed.step";
import { stepMarkReady } from "@vf/production/application/steps/markReady.step";
import { stepPlanScenes } from "@vf/production/application/steps/planScenes.step";
import { stepResearch } from "@vf/production/application/steps/research.step";
import { stepScript } from "@vf/production/application/steps/script.step";

// Register all production Step Functions task handlers
export function productionSteps(invoker: Invoker): LayerRegistry {
  return {
    "production.step.loadContext": (payload, ctx) => stepLoadContext(invoker, payload as BuildInput, ctx),
    "production.step.research": (payload, ctx) => stepResearch(invoker, payload as BuildInput, ctx),
    "production.step.script": (payload, ctx) => stepScript(invoker, payload as BuildInput, ctx),
    "production.step.planScenes": (payload, ctx) => stepPlanScenes(invoker, payload as BuildInput, ctx),
    "production.step.assets": (payload, ctx) => stepAssets(invoker, payload as BuildInput, ctx),
    "production.step.finalize": (payload, ctx) => stepFinalize(invoker, payload as BuildInput, ctx),
    "production.step.buildManifest": (payload, ctx) => stepBuildManifest(invoker, payload as BuildInput, ctx),
    "production.step.enqueueRender": (payload, ctx) => stepEnqueueRender(invoker, payload as BuildInput, ctx),
    "production.step.markReady": (payload, ctx) => stepMarkReady(invoker, payload as BuildInput, ctx),
    "production.step.markFailed": (payload, ctx) =>
      stepMarkFailed(invoker, payload as BuildInput & { step?: string; message?: string }, ctx),
  };
}
