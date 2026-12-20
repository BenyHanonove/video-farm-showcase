// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Job handlers
import { runGenerateBibleJob } from "@vf/channels/application/jobs/bible/bible.generate.job";
import { runReviseBibleJob } from "@vf/channels/application/jobs/bible/bible.revise.job";

// Register all channels background job handlers
export function channelsJobs(invoker: Invoker): LayerRegistry {
  return {
    "channels.job.generateBible": (payload, ctx) =>
      runGenerateBibleJob(invoker, payload as { id: string; hint?: string }, ctx),
    "channels.job.reviseBible": (payload, ctx) =>
      runReviseBibleJob(invoker, payload as { id: string; text: string }, ctx),
  };
}
