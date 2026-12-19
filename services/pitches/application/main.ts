// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application use cases
import {
  approvePitchUseCase,
  batchPitchesUseCase,
  commentPitchUseCase,
  generatePitchesUseCase,
  getPitchUseCase,
  listPitchesUseCase,
  rejectPitchUseCase,
  runGeneratePitchesJob,
  runRevisePitchJob,
} from "@vf/pitches/application/use-cases";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]pitches-application
export const handler = createLayerHandler({
  "pitches.command.generate": (payload, ctx) =>
    generatePitchesUseCase(invoker, payload as { channelId: string; count: number; hint?: string }, ctx),
  "pitches.query.list": (payload, ctx) =>
    listPitchesUseCase(invoker, (payload ?? {}) as { status?: string; channelId?: string; limit?: number }, ctx),
  "pitches.query.get": (payload, ctx) =>
    getPitchUseCase(invoker, payload as { id: string }, ctx),
  "pitches.command.comment": (payload, ctx) =>
    commentPitchUseCase(invoker, payload as { id: string; text: string; timestamp: number }, ctx),
  "pitches.command.approve": (payload, ctx) =>
    approvePitchUseCase(invoker, payload as { id: string; timestamp?: number }, ctx),
  "pitches.command.reject": (payload, ctx) =>
    rejectPitchUseCase(invoker, payload as { id: string; timestamp?: number; reason?: string }, ctx),
  "pitches.command.batch": (payload, ctx) =>
    batchPitchesUseCase(invoker, payload as { approve?: string[]; reject?: string[]; comments?: Record<string, string> }, ctx),
  "pitches.job.generate": (payload, ctx) =>
    runGeneratePitchesJob(invoker, payload as { channelId: string; pitchIds: string[]; count: number; hint?: string }, ctx),
  "pitches.job.revise": (payload, ctx) =>
    runRevisePitchJob(invoker, payload as { id: string; channelId: string; text: string }, ctx),
});
