// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application use cases and workflow step handlers
import {
  approveVideoUseCase,
  getCostsUseCase,
  getFleetUseCase,
  getVideoUseCase,
  listVideosUseCase,
  markPublishedUseCase,
  rejectVideoUseCase,
  requestChangesUseCase,
  retryVideoUseCase,
  startBuildUseCase,
  stepAssets,
  stepBuildManifest,
  stepEnqueueRender,
  stepFinalize,
  stepLoadContext,
  stepMarkFailed,
  stepMarkReady,
  stepPlanScenes,
  stepResearch,
  stepScript,
  type BuildInput,
} from "@vf/production/application/use-cases";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]production-application
export const handler = createLayerHandler({
  "production.command.startBuild": (payload, ctx) =>
    startBuildUseCase(invoker, payload as { channelId: string; pitchId: string }, ctx),
  "production.query.list": (payload, ctx) =>
    listVideosUseCase(invoker, (payload ?? {}) as { channelId?: string; status?: string }, ctx),
  "production.query.get": (payload, ctx) => getVideoUseCase(invoker, payload as { id: string }, ctx),
  "production.command.retry": (payload, ctx) => retryVideoUseCase(invoker, payload as { id: string }, ctx),
  "production.command.approve": (payload, ctx) =>
    approveVideoUseCase(invoker, payload as { id: string; timestamp: number }, ctx),
  "production.command.requestChanges": (payload, ctx) =>
    requestChangesUseCase(invoker, payload as { id: string; text: string; scope: "metadata" | "thumbnail" | "rebuild"; timestamp: number }, ctx),
  "production.command.reject": (payload, ctx) =>
    rejectVideoUseCase(invoker, payload as { id: string; timestamp: number; reason?: string }, ctx),
  "production.command.markPublished": (payload, ctx) =>
    markPublishedUseCase(invoker, payload as { id: string; youtubeVideoId: string; timestamp: number }, ctx),
  "production.query.costs": (payload, ctx) =>
    getCostsUseCase(invoker, (payload ?? {}) as { channelId?: string; from?: string; to?: string }, ctx),
  "production.query.fleet": (_payload, ctx) => getFleetUseCase(invoker, ctx),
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
