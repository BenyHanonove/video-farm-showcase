// Shared types
import type { Invoker, LayerRegistry, Visuals } from "@vf/shared";

// Request types
import type { CreatePitchRequest, UpdatePitchRequest } from "@vf/pitches/domain/pitches.contract";

// Command handlers
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { commentPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.comment";
import { createPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.create";
import { deletePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.delete";
import { regenerateThumbnailPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.regenerateThumbnail";
import { updatePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.update";
import { rejectPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.reject";
import { applyPitchChatCommand, undoPitchChatCommand } from "@vf/pitches/application/commands/pitchChat/pitchChat.change";
import { sendPitchChatCommand } from "@vf/pitches/application/commands/pitchChat/pitchChat.send";
import { batchPitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.batch";
import { generatePitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.generate";

// Register all pitches command handlers
export function pitchesCommands(invoker: Invoker): LayerRegistry {
  return {
    "pitches.command.generate": (payload, ctx) =>
      generatePitchesCommand(invoker, payload as { channelId: string; count: number; hint?: string }, ctx),
    "pitches.command.create": (payload, ctx) =>
      createPitchCommand(invoker, payload as CreatePitchRequest & { channelId: string }, ctx),
    "pitches.command.update": (payload, ctx) =>
      updatePitchCommand(invoker, payload as UpdatePitchRequest & { id: string }, ctx),
    "pitches.command.delete": (payload, ctx) =>
      deletePitchCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "pitches.command.regenerateThumbnail": (payload, ctx) =>
      regenerateThumbnailPitchCommand(invoker, payload as { id: string; note?: string; timestamp: number }, ctx),
    "pitches.command.comment": (payload, ctx) =>
      commentPitchCommand(invoker, payload as { id: string; text: string; timestamp: number }, ctx),
    "pitches.command.approve": (payload, ctx) =>
      approvePitchCommand(invoker, payload as { id: string; timestamp?: number; visuals?: Visuals }, ctx),
    "pitches.command.reject": (payload, ctx) =>
      rejectPitchCommand(invoker, payload as { id: string; timestamp?: number; reason?: string }, ctx),
    "pitches.command.sendChat": (payload, ctx) =>
      sendPitchChatCommand(invoker, payload as { id: string; text: string }, ctx),
    "pitches.command.applyChat": (payload, ctx) =>
      applyPitchChatCommand(invoker, payload as { id: string; messageId: string }, ctx),
    "pitches.command.undoChat": (payload, ctx) =>
      undoPitchChatCommand(invoker, payload as { id: string; messageId: string }, ctx),
    "pitches.command.batch": (payload, ctx) =>
      batchPitchesCommand(
        invoker,
        payload as { approve?: string[]; reject?: string[]; comments?: Record<string, string>; timestamp?: number },
        ctx,
      ),
  };
}
