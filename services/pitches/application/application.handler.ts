// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application CQRS queries and commands
import {
  getPitchQuery,
  listPitchesQuery,
} from "@vf/pitches/application/pitches.query";
import {
  approvePitchCommand,
  batchPitchesCommand,
  commentPitchCommand,
  generatePitchesCommand,
  rejectPitchCommand,
  runGeneratePitchesJob,
  runRevisePitchJob,
} from "@vf/pitches/application/pitches.command";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]pitches-application
export const handler = createLayerHandler({
  "pitches.command.generate": (payload, ctx) =>
    generatePitchesCommand(invoker, payload as { channelId: string; count: number; hint?: string }, ctx),
  "pitches.query.list": (payload, ctx) =>
    listPitchesQuery(invoker, (payload ?? {}) as { status?: string; channelId?: string; limit?: number }, ctx),
  "pitches.query.get": (payload, ctx) =>
    getPitchQuery(invoker, payload as { id: string }, ctx),
  "pitches.command.comment": (payload, ctx) =>
    commentPitchCommand(invoker, payload as { id: string; text: string; timestamp: number }, ctx),
  "pitches.command.approve": (payload, ctx) =>
    approvePitchCommand(invoker, payload as { id: string; timestamp?: number }, ctx),
  "pitches.command.reject": (payload, ctx) =>
    rejectPitchCommand(invoker, payload as { id: string; timestamp?: number; reason?: string }, ctx),
  "pitches.command.batch": (payload, ctx) =>
    batchPitchesCommand(
      invoker,
      payload as { approve?: string[]; reject?: string[]; comments?: Record<string, string>; timestamp?: number },
      ctx,
    ),
  "pitches.job.generate": (payload, ctx) =>
    runGeneratePitchesJob(invoker, payload as { channelId: string; pitchIds: string[]; count: number; hint?: string }, ctx),
  "pitches.job.revise": (payload, ctx) =>
    runRevisePitchJob(invoker, payload as { id: string; channelId: string; text: string }, ctx),
});
