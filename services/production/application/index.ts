// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application commands, queries, and workflow steps
import { approveVideoCommand } from "@vf/production/application/commands/src/approveVideo.command";
import { markPublishedCommand } from "@vf/production/application/commands/src/markPublished.command";
import { rejectVideoCommand } from "@vf/production/application/commands/src/rejectVideo.command";
import { requestChangesCommand } from "@vf/production/application/commands/src/requestChanges.command";
import { retryVideoCommand } from "@vf/production/application/commands/src/retryVideo.command";
import { startBuildCommand } from "@vf/production/application/commands/src/startBuild.command";
import { getCostsQuery } from "@vf/production/application/queries/src/getCosts.query";
import { getFleetQuery } from "@vf/production/application/queries/src/getFleet.query";
import { getVideoQuery } from "@vf/production/application/queries/src/getVideo.query";
import { listVideosQuery } from "@vf/production/application/queries/src/listVideos.query";
import { stepAssets } from "@vf/production/application/steps/src/assets.step";
import { stepBuildManifest } from "@vf/production/application/steps/src/buildManifest.step";
import { stepEnqueueRender } from "@vf/production/application/steps/src/enqueueRender.step";
import { stepFinalize } from "@vf/production/application/steps/src/finalize.step";
import { stepLoadContext } from "@vf/production/application/steps/src/loadContext.step";
import { stepMarkFailed } from "@vf/production/application/steps/src/markFailed.step";
import { stepMarkReady } from "@vf/production/application/steps/src/markReady.step";
import { stepPlanScenes } from "@vf/production/application/steps/src/planScenes.step";
import { stepResearch } from "@vf/production/application/steps/src/research.step";
import { stepScript } from "@vf/production/application/steps/src/script.step";
import type { BuildInput } from "@vf/production/application/types/production.types";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]production-application
export const handler = createLayerHandler({
  "production.command.startBuild": (payload, ctx) =>
    startBuildCommand(invoker, payload as { channelId: string; pitchId: string }, ctx),
  "production.query.list": (payload, ctx) =>
    listVideosQuery(invoker, (payload ?? {}) as { channelId?: string; status?: string }, ctx),
  "production.query.get": (payload, ctx) => getVideoQuery(invoker, payload as { id: string }, ctx),
  "production.command.retry": (payload, ctx) =>
    retryVideoCommand(invoker, payload as { id: string; resumeFrom?: string }, ctx),
  "production.command.approve": (payload, ctx) =>
    approveVideoCommand(invoker, payload as { id: string; timestamp: number }, ctx),
  "production.command.requestChanges": (payload, ctx) =>
    requestChangesCommand(
      invoker,
      payload as { id: string; text: string; scope: "metadata" | "thumbnail" | "rebuild"; timestamp: number },
      ctx,
    ),
  "production.command.reject": (payload, ctx) =>
    rejectVideoCommand(invoker, payload as { id: string; timestamp: number; reason?: string }, ctx),
  "production.command.markPublished": (payload, ctx) =>
    markPublishedCommand(invoker, payload as { id: string; youtubeVideoId: string; timestamp: number }, ctx),
  "production.query.costs": (payload, ctx) =>
    getCostsQuery(invoker, (payload ?? {}) as { channelId?: string; from?: string; to?: string }, ctx),
  "production.query.fleet": (_payload, ctx) => getFleetQuery(invoker, ctx),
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
});
