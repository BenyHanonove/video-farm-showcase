// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application commands, jobs, and queries
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { batchPitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.batch";
import { commentPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.comment";
import { generatePitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.generate";
import { rejectPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.reject";
import { runGeneratePitchesJob } from "@vf/pitches/application/jobs/generatePitches.job";
import { runRevisePitchJob } from "@vf/pitches/application/jobs/revisePitch.job";
import { getPitchQuery } from "@vf/pitches/application/queries/pitch/pitch.get";
import { listPitchesQuery } from "@vf/pitches/application/queries/pitches/pitches.list";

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
