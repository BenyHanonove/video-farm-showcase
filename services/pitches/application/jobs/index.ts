// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Job handlers
import { runGeneratePitchesJob } from "@vf/pitches/application/jobs/generatePitches.job";
import { runRevisePitchJob } from "@vf/pitches/application/jobs/revisePitch.job";

// Register all pitches background job handlers
export function pitchesJobs(invoker: Invoker): LayerRegistry {
  return {
    "pitches.job.generate": (payload, ctx) =>
      runGeneratePitchesJob(invoker, payload as { channelId: string; pitchIds: string[]; count: number; hint?: string }, ctx),
    "pitches.job.revise": (payload, ctx) =>
      runRevisePitchJob(invoker, payload as { id: string; channelId: string; text: string }, ctx),
  };
}
