// Shared types
import type { Invoker, LayerRegistry, Visuals } from "@vf/shared";

// Command handlers
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { commentPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.comment";
import { rejectPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.reject";
import { batchPitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.batch";
import { generatePitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.generate";

// Register all pitches command handlers
export function pitchesCommands(invoker: Invoker): LayerRegistry {
  return {
    "pitches.command.generate": (payload, ctx) =>
      generatePitchesCommand(invoker, payload as { channelId: string; count: number; hint?: string }, ctx),
    "pitches.command.comment": (payload, ctx) =>
      commentPitchCommand(invoker, payload as { id: string; text: string; timestamp: number }, ctx),
    "pitches.command.approve": (payload, ctx) =>
      approvePitchCommand(invoker, payload as { id: string; timestamp?: number; visuals?: Visuals }, ctx),
    "pitches.command.reject": (payload, ctx) =>
      rejectPitchCommand(invoker, payload as { id: string; timestamp?: number; reason?: string }, ctx),
    "pitches.command.batch": (payload, ctx) =>
      batchPitchesCommand(
        invoker,
        payload as { approve?: string[]; reject?: string[]; comments?: Record<string, string>; timestamp?: number },
        ctx,
      ),
  };
}
