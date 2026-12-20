// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application commands, jobs, and queries
import { approvePitchCommand } from "@vf/pitches/application/commands/src/approvePitch.command";
import { batchPitchesCommand } from "@vf/pitches/application/commands/src/batchPitches.command";
import { commentPitchCommand } from "@vf/pitches/application/commands/src/commentPitch.command";
import { generatePitchesCommand } from "@vf/pitches/application/commands/src/generatePitches.command";
import { rejectPitchCommand } from "@vf/pitches/application/commands/src/rejectPitch.command";
import { runGeneratePitchesJob } from "@vf/pitches/application/jobs/src/generatePitches.job";
import { runRevisePitchJob } from "@vf/pitches/application/jobs/src/revisePitch.job";
import { getPitchQuery } from "@vf/pitches/application/queries/src/getPitch.query";
import { listPitchesQuery } from "@vf/pitches/application/queries/src/listPitches.query";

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
