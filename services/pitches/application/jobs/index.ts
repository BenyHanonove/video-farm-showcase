// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Job handlers
import { runGeneratePitchesJob } from "@vf/pitches/application/jobs/generatePitches.job";
import { runChatPitchJob } from "@vf/pitches/application/jobs/pitch/pitch.chat.job";
import { runThumbnailPitchJob } from "@vf/pitches/application/jobs/pitch/pitch.thumbnail.job";
import { runRevisePitchJob } from "@vf/pitches/application/jobs/revisePitch.job";

// Register all pitches background job handlers
export function pitchesJobs(invoker: Invoker): LayerRegistry {
  return {
    "pitches.job.generate": (payload, ctx) =>
      runGeneratePitchesJob(invoker, payload as { channelId: string; pitchIds: string[]; count: number; hint?: string }, ctx),
    "pitches.job.revise": (payload, ctx) =>
      runRevisePitchJob(invoker, payload as { id: string; channelId: string; timestamp: number; text: string }, ctx),
    "pitches.job.thumbnail": (payload, ctx) =>
      runThumbnailPitchJob(invoker, payload as { id: string; channelId: string; timestamp: number; note?: string }, ctx),
    "pitches.job.chat": (payload, ctx) =>
      runChatPitchJob(invoker, payload as { id: string; channelId: string; turnId: string }, ctx),
  };
}
