// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application commands, queries, and workflow steps
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { markPublishedCommand } from "@vf/production/application/commands/video/video.publish";
import { rejectVideoCommand } from "@vf/production/application/commands/video/video.reject";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
import { getCostsQuery } from "@vf/production/application/queries/costs/costs.get";
import { getFleetQuery } from "@vf/production/application/queries/fleet/fleet.get";
import { getVideoQuery } from "@vf/production/application/queries/video/video.get";
import { listVideosQuery } from "@vf/production/application/queries/video/videos.list";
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
